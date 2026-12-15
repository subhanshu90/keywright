; ===================================================================================================
; Firmware+ add-on for the Portronics Hydra 10 (Sinowealth SH68F90A / BYK916, 8051), version 2
;
; v1 (unchanged behaviour):
;   GET feature 6 with pending cmd 0x8A   -> status block instead of flash
;   SET feature 5 [05 8B sub ..]          -> queue one whitelisted system function (sub-code)
;   main-loop hook                        -> runs the queued function through fn_system_function 0x34F8
; v2 (new): host-driven per-key lighting ("direct mode")
;   SET feature 6, 1032 bytes: [06 8D flags tmo 46 2B 00 00] + 357 frame bytes + 667 padding bytes
;                                         -> one frame, in the layout of the LED frame buffer XRAM 0x01AE
;   SET feature 5 [05 8D 00 00 00 00]     -> leave direct mode now
;   While direct mode is on the lighting engine (0x0441) is held, the indicators still paint, and the mode
;   ends by itself when no frame has arrived for tmo half-periods of the 8-bit tick counter (128 ticks each;
;   tmo 0 = 32, about 2 s at the inferred 0.495 ms tick).
;   The command byte is 0x8D, not 0x8C: v1's checks use [05 8C ..] as their example of an unknown command
;   that must still reach the stock code, and v2 keeps that behaviour.
;
; Flash: section A = 0xB000-0xB1FF (sector 0x58: blank, never referenced, outside the host's erase range,
; holds the "FW+" tag and the v1 code); section B = 0xAEC0-0xAFFF (the blank tail of sector 0x57, behind the
; last stock instruction at 0xAEBE; never referenced; also outside the host's erase range). See README-v2.md.
;
; XRAM: 0x0E00-0x0E27 as v1. v2 adds 0x0E1E/0x0E1F (the status block's formerly reserved bytes become live
; fields), 0x0E28-0x0E2E (variables) and 0x0E40-0x0FA7 (frame receive buffer). The C51 start-up clears
; 0x0000-0x0FFF and no stock instruction references 0x0C4F-0x10FF (byte-pattern scan of 0x0000-0xAEBE).
;
; Register rules:
;   * fp_get / fp_set5 / fp_s6 run inside the USB ISR (vector 0x3B -> A72C saves ACC,B,DPTR,PSW,R0-R7,
;     then 0x927A -> 0x0200). They may use A, B, DPTR, R0-R7 and C freely (bank 0).
;   * fp_rd replaces the tail of 0x99A8 (called directly from 0x9AB7): only A, C, DPTR, R2, R4, R6, R7.
;   * fp_main runs in the main loop between LCALL 0xAE63 and LCALL 0x0441; no register is live there.
;   * fp_eng replaces the first instructions of the engine 0x0441 (called from 0x76E6 and 0x6EEF): it only
;     uses A and DPTR, which the engine sets itself (CLR A / MOV DPTR,#0x0BD5) before continuing.
; ===================================================================================================

SB          EQU 0x0E00          ; 32-byte status snapshot
SB_HI       EQU 0x0E
SB_LO       EQU 0x00
SB_LEN      EQU 0x20
FP_Q        EQU 0x0E20          ; queued sub-code (0 = empty)
FP_LAST     EQU 0x0E21          ; last sub-code executed
FP_EXEC     EQU 0x0E22          ; executed counter
FP_REJ      EQU 0x0E23          ; rejected 0x8B requests
FP_STRM     EQU 0x0E24          ; 1 = the bit-2B.0 EP0 stream comes from SB instead of flash
FP_S242     EQU 0x0E25          ; saved bit 24.2
FP_SAFC     EQU 0x0E26          ; saved XRAM 0x0AFC
FP_ACC      EQU 0x0E27          ; accepted 0x8B requests
TAG_VER     EQU 0x02            ; "FW+" version byte at 0xB000 (v1 = 01)
SB_VER      EQU 0x01            ; status block layout: still 1 (bytes 0x00-0x1D unchanged, 0x1E/0x1F defined)
NSNAP       EQU 19              ; XRAM fields copied by the table loop (offsets 0x04-0x16)

; ---- v2 variables
DM_ACT      EQU 0x0E1E          ; status +0x1E: 0 = off, else direct mode on (= timeout in force)
DM_NFR      EQU 0x0E1F          ; status +0x1F: complete frames received (mod 256)
DM_LAST     EQU 0x0E28          ; bit 7 of the tick counter when last looked at
DM_IDLE     EQU 0x0E29          ; half-periods (128 ticks) since the last frame
DM_TMO      EQU 0x0E2A          ; timeout in force, in half-periods; 0 = leave at the next pass
FR_RDY      EQU 0x0E2B          ; 1 = a complete frame waits in FBUF   (ISR sets, main loop clears)
FR_FLG      EQU 0x0E2C          ; its flags          } written by the ISR when a frame header arrives
FR_TMO      EQU 0x0E2D          ; its timeout byte   }
RX_LEFT     EQU 0x0E2E          ; data packets still expected in the frame transfer in progress (0 = none)
FBUF        EQU 0x0E40          ; frame receive buffer, 45 packets x 8 = 360 bytes (0x0E40-0x0FA7)
FLEN        EQU 357             ; 17 channels x 21 bytes (rows 0-6 x R,G,B), the layout of XRAM 0x01AE
FPKT        EQU 45              ; data packets stored (45 x 8 >= FLEN); FBUF's low byte is a multiple of 8
CMD_DM      EQU 0x8D            ; direct-mode command byte (report 5 and report 6)
DEF_TMO     EQU 32              ; default timeout: 32 half-periods = 4096 ticks

DPL         EQU 0x82
DPH         EQU 0x83
B           EQU 0xF0
EA          EQU 0xAF            ; IE.7
ACC0        EQU 0xE0
F0          EQU 0xD5            ; PSW.5, never used by the stock firmware
B24_2       EQU 0x22            ; bit 24.2: 1 = key released, 0 = pressed (set by 0x6D1F per event)
B2B_0       EQU 0x58            ; bit 2B.0: selects the 0x99BD branch of the EP0 copy routine
B29_3       EQU 0x4B            ; bit 29.3: boot animation pending
B26_1       EQU 0x31            ; bit 26.1: force LED engine re-init
B20_0       EQU 0x00            ; bit 20.0: backlight off
B27_3       EQU 0x3B            ; bit 27.3: engine latched off (Fn+G hold)
B27_5       EQU 0x3D            ; bit 27.5: Fn lock
B25_6       EQU 0x2E            ; bit 25.6: Win lock (mirror of XRAM 0x03A0)
B25_5       EQU 0x2D            ; bit 25.5: key lock (mirror of XRAM 0x03A1)
B29_5       EQU 0x4D            ; bit 29.5: vendor session (0xA5) open
B28_5       EQU 0x45            ; bit 28.5: pairing in progress
F8_5        EQU 0xFD            ; SFR 0xF8 bit 5 (charger / VBUS sense input)
F8_7        EQU 0xFF            ; SFR 0xF8 bit 7 (charge-state input)

; original firmware addresses
FW_GET_CONT EQU 0x273C          ; ADD A,#0x7D (cmd range check) after the displaced MOV R0,#9 / MOV A,@R0
FW_EP0_ARM  EQU 0x2A0C          ; ORL 0x97,#0x04 ; RET   (common exit of the GET feature-6 cases)
FW_RD_B0    EQU 0x99BD          ; bit-2B.0 = 1 branch of 0x99A8 (MOVC copy)
FW_RD_NB0   EQU 0x99F3          ; bit-2B.0 = 0 branch of 0x99A8 (MOVC copy)
FW_SET5_JZ  EQU 0x02C0          ; JZ 0x02C5 / LJMP 0x0433 after the displaced MOV A,R5 / XRL A,#5
FW_SET_DONE EQU 0x0433          ; SJMP 0x043A -> ANL 0x9B,#F0 ; ORL 0x97,#04 ; RET (status stage)
FW_EP0_STS  EQU 0x043A          ; ANL 0x9B,#F0 ; ORL 0x97,#04 ; RET
FW_S6_CONT  EQU 0x02F5          ; MOVX A,@DPTR after the displaced CLR C / MOV DPTR,#0x0C19
FW_ENG_CONT EQU 0x0445          ; MOVX @DPTR,A after the displaced CLR A / MOV DPTR,#0x0BD5
FW_SCAN     EQU 0xAE63          ; scan_process_if_ready (displaced LCALL)
FW_SYSFN    EQU 0x34F8          ; fn_system_function (sub-code in XRAM 0x0AFC)
FW_LEDRSV   EQU 0x85F3          ; R7 = row, R5 = channel -> R7 = 1 if an indicator owns that LED
X_SUB       EQU 0x0AFC          ; key-entry sub-code byte read by 0x34F8
EP0_IN1     EQU 0x1109          ; EP0 IN FIFO byte 1 (byte 0 = report ID 6, already written at 0x2736)
EP0_OUT0    EQU 0x1100          ; EP0 OUT FIFO byte 0 (report ID)
EP0_OUT1    EQU 0x1101          ; EP0 OUT FIFO byte 1
X_XADDR     EQU 0x0C1A          ; EP0 IN stream source address hi:lo
X_XLEN      EQU 0x0C0F          ; EP0 IN stream remaining length hi:lo
X_XSTATE    EQU 0x0C1E          ; EP0 state (1 = more IN data, 9 = SET_REPORT data stage)
X_SRCPTR    EQU 0x0BEF          ; 0x99A8's source pointer copy (overlay local)
X_RXCNT     EQU 0x0C12          ; SET_REPORT bytes received so far hi:lo (zeroed by the SETUP handler 0x8E7E)
X_WLEN      EQU 0x0C18          ; SET_REPORT wLength hi:lo
X_ENGMODE   EQU 0x05A8          ; mode the engine last initialised (0xFF = force a full re-init)
X_TICK      EQU 0x05A9          ; 8-bit counter, +1 per tick ISR, never written elsewhere
X_BRIGHT    EQU 0x0B00          ; live brightness 0-4 (recomputed from the saved effect every main-loop pass)
X_FRAME     EQU 0x01AE          ; LED frame buffer [channel*21 + row*3 + R/G/B]
SFR_OUTCNT  EQU 0x9E            ; EP0 OUT byte count (cleared to hand the buffer back, as 0xACE2 does)
SFR_EP0CON  EQU 0x97            ; EP0 control (bit 2 = ready, as 0xACE2 / 0x043A do)

; ===================================================================================================
; Section A: 0xB000-0xB1FF
; ===================================================================================================
            ORG 0xB000
fp_tag:     DB "FW+", TAG_VER   ; marker, readable with cmd 0x84 at 0xB000 (never executed)

; ---------------------------------------------------------------------------------------------------
; H1: GET feature 6, entered by LJMP from 0x2739 (replaces 78 09 E6 = MOV R0,#9 ; MOV A,@R0)   [v1]
; ---------------------------------------------------------------------------------------------------
fp_get:     MOV R0,#0x09        ; displaced
            MOV A,@R0           ; displaced: A = pending command from SET feature 5
            CJNE A,#0x8A,get_other
            LCALL fp_snap
            MOV DPTR,#EP0_IN1   ; header bytes 1-7: 8A hi lo 8A 00 00 00 (same layout as 0x83-0x89)
            MOV A,#0x8A
            MOVX @DPTR,A
            INC DPTR
            MOV A,0x0A          ; IRAM 0x0A = hi byte from SET feature 5
            MOVX @DPTR,A
            INC DPTR
            MOV A,0x0B          ; IRAM 0x0B = lo byte
            MOVX @DPTR,A
            INC DPTR
            MOV A,#0x8A
            MOVX @DPTR,A
            INC DPTR
            CLR A
            MOVX @DPTR,A
            INC DPTR
            MOVX @DPTR,A
            INC DPTR
            MOVX @DPTR,A
            MOV DPTR,#X_XADDR   ; stream source = SB
            MOV A,#SB_HI
            MOVX @DPTR,A
            INC DPTR
            MOV A,#SB_LO
            MOVX @DPTR,A
            MOV DPTR,#X_XLEN    ; 0x0400 more bytes, exactly like cmds 0x84-0x89 (8 + 1024 = 1032)
            MOV A,#0x04
            MOVX @DPTR,A
            INC DPTR
            CLR A
            MOVX @DPTR,A
            INC A               ; A = 1
            MOV DPTR,#X_XSTATE
            MOVX @DPTR,A
            MOV DPTR,#FP_STRM
            MOVX @DPTR,A
            SETB B2B_0          ; route the following IN packets through fp_rd
            LJMP FW_EP0_ARM
get_other:  MOV R7,A            ; any other command: stream from flash as before
            CLR A
            MOV DPTR,#FP_STRM
            MOVX @DPTR,A
            MOV A,R7
            LJMP FW_GET_CONT

; ---------------------------------------------------------------------------------------------------
; status snapshot (USB ISR context)   [v1 layout. Two code changes, same result: the flag byte is shifted
; together with RRC instead of set bit by bit, and +0x1E/+0x1F are no longer zeroed because they are now
; the live direct-mode fields DM_ACT and DM_NFR]
; ---------------------------------------------------------------------------------------------------
fp_snap:    MOV DPTR,#SB
            MOV A,#0x46         ; 'F'
            MOVX @DPTR,A
            INC DPTR
            MOV A,#0x2B         ; '+'
            MOVX @DPTR,A
            INC DPTR
            MOV A,#SB_VER
            MOVX @DPTR,A
            INC DPTR
            MOV A,#SB_LEN
            MOVX @DPTR,A
            MOV R6,#0x00
snap_loop:  MOV A,R6
            ADD A,R6            ; 2*i
            MOV R5,A
            MOV DPTR,#snap_tab
            MOVC A,@A+DPTR      ; source hi
            MOV R4,A
            MOV A,R5
            INC A
            MOVC A,@A+DPTR      ; source lo
            MOV DPL,A
            MOV DPH,R4
            MOVX A,@DPTR
            MOV R7,A
            MOV A,R6
            ADD A,#0x04         ; SB_LO + 4 + i
            MOV DPL,A
            MOV DPH,#SB_HI
            MOV A,R7
            MOVX @DPTR,A
            INC R6
            CJNE R6,#NSNAP,snap_loop
            INC DPTR            ; SB + 0x17
            MOV A,0xF8          ; port F8 pins
            MOVX @DPTR,A
            INC DPTR            ; SB + 0x18: flag byte, bit 0 first (each RRC moves the earlier bits down)
            MOV C,F8_5          ; b0
            RRC A
            MOV C,F8_7          ; b1
            RRC A
            MOV C,B20_0         ; b2
            RRC A
            MOV C,B27_5         ; b3
            RRC A
            MOV C,B25_6         ; b4
            RRC A
            MOV C,B25_5         ; b5
            RRC A
            MOV C,B29_5         ; b6
            RRC A
            MOV C,B28_5         ; b7
            RRC A
            MOVX @DPTR,A
            INC DPTR            ; SB + 0x19..0x1D: raw bit bytes 0x20, 0x25, 0x27, 0x28, 0x29
            MOV A,0x20
            MOVX @DPTR,A
            INC DPTR
            MOV A,0x25
            MOVX @DPTR,A
            INC DPTR
            MOV A,0x27
            MOVX @DPTR,A
            INC DPTR
            MOV A,0x28
            MOVX @DPTR,A
            INC DPTR
            MOV A,0x29
            MOVX @DPTR,A
            RET                 ; SB + 0x1E/0x1F = DM_ACT / DM_NFR, kept live by v2

; ---------------------------------------------------------------------------------------------------
; H3: SET feature 5, entered by LJMP from 0x02BD (replaces ED 64 05 = MOV A,R5 ; XRL A,#5)
;     R5 = OUT byte 0 (report ID); bytes 0x75/0xA5/0x5A were already handled before 0x02BD
;     [v1, plus cmd 0x8D: op 00 = leave direct mode; any other op is ACKed and ignored]
; ---------------------------------------------------------------------------------------------------
fp_set5:    MOV A,R5            ; displaced
            XRL A,#0x05         ; displaced
            JNZ s5_back         ; not report 5: original path (A != 0 -> LJMP 0x0433)
            MOV DPTR,#EP0_OUT1
            MOVX A,@DPTR        ; command byte
            CJNE A,#0x8B,s5_dm
            INC DPTR
            MOVX A,@DPTR        ; sub-code
            MOV R7,A
            MOV DPTR,#fp_wl
s5_wl:      CLR A
            MOVC A,@A+DPTR
            JZ s5_rej
            XRL A,R7
            JZ s5_ok
            INC DPTR
            SJMP s5_wl
s5_ok:      MOV DPTR,#FP_Q      ; queue it (a newer request replaces an unexecuted one)
            MOV A,R7
            MOVX @DPTR,A
            MOV DPTR,#FP_ACC
            SJMP s5_inc
s5_rej:     MOV DPTR,#FP_REJ
s5_inc:     MOVX A,@DPTR
            INC A
            MOVX @DPTR,A
s5_ack:     LJMP FW_SET_DONE    ; ACK like 0xA5/0x5A; IRAM 0x08-0x0F (pending GET cmd) untouched
s5_dm:      CJNE A,#CMD_DM,s5_back0
            INC DPTR
            MOVX A,@DPTR        ; op
            JNZ s5_ack          ; only op 00 is defined; others: ACK, no effect
            MOV DPTR,#DM_TMO    ; leave: timeout 0 ends direct mode at the next main-loop pass,
            MOVX @DPTR,A        ; and a frame not painted yet is dropped (A = 0)
            INC DPTR            ; FR_RDY
            MOVX @DPTR,A
            SJMP s5_ack
s5_back0:   CLR A               ; report 5, other cmd: A = 0 so 0x02C0 takes JZ 0x02C5 (store cmd)
s5_back:    LJMP FW_SET5_JZ

; ---------------------------------------------------------------------------------------------------
; H4: main loop, LCALL from 0x76E3 (replaces 12 AE 63 = LCALL 0xAE63)   [v1, then the v2 direct-mode step]
; ---------------------------------------------------------------------------------------------------
fp_main:    LCALL FW_SCAN       ; displaced: matrix events / Fn keys
            MOV DPTR,#FP_Q
            MOV C,EA            ; atomic fetch-and-clear against the USB ISR
            CLR EA
            MOVX A,@DPTR
            MOV R7,A
            CLR A
            MOVX @DPTR,A
            MOV EA,C
            MOV A,R7
            JZ m_done
            MOV DPTR,#fp_wl     ; defence in depth: only whitelisted sub-codes ever reach 0x34F8
m_wl:       CLR A
            MOVC A,@A+DPTR
            JZ m_done
            XRL A,R7
            JZ m_go
            INC DPTR
            SJMP m_wl
m_go:       MOV C,B24_2         ; save bit 24.2 and XRAM 0x0AFC
            CLR A
            RLC A
            MOV DPTR,#FP_S242
            MOVX @DPTR,A
            MOV DPTR,#X_SUB
            MOVX A,@DPTR
            MOV DPTR,#FP_SAFC
            MOVX @DPTR,A
            MOV DPTR,#X_SUB     ; present the request as a key press of a type-0x0E key
            MOV A,R7
            MOVX @DPTR,A
            MOV DPTR,#FP_LAST
            MOVX @DPTR,A
            CLR B24_2
            LCALL FW_SYSFN
            MOV DPTR,#FP_SAFC   ; restore
            MOVX A,@DPTR
            MOV DPTR,#X_SUB
            MOVX @DPTR,A
            MOV DPTR,#FP_S242
            MOVX A,@DPTR
            RRC A
            MOV B24_2,C
            JB B29_3,m_cnt      ; as 0x6EEA-0x6EED after every key event
            SETB B26_1
m_cnt:      MOV DPTR,#FP_EXEC
            MOVX A,@DPTR
            INC A
            MOVX @DPTR,A
m_done:     LJMP dm_main        ; v2: direct-mode step (section B); it returns to 0x76E6

; ---------------------------------------------------------------------------------------------------
; H6: LED engine entry, LJMP from 0x0441 (replaces E4 90 0B = CLR A ; MOV DPTR,#0x0BD5 [first 3 of 4])
;     Called from the main loop (0x76E6) and after every key event (0x6EEF).
;     In direct mode the engine is skipped, so no effect step, init or key reaction paints the frame
;     buffer. The engine still runs when it would show nothing anyway (backlight off 20.0, latched off
;     27.3): those paths blank the LEDs except the indicators, as in stock. (Its third special path, bit
;     27.2, is never set by the stock code - only cleared at 0x50EC - so it is not checked.)
; ---------------------------------------------------------------------------------------------------
fp_eng:     MOV DPTR,#DM_ACT
            MOVX A,@DPTR
            JZ e_run
            JB B20_0,e_run
            JB B27_3,e_run
            RET                 ; held: the frame buffer belongs to the host
e_run:      CLR A               ; displaced
            MOV DPTR,#0x0BD5    ; displaced
            LJMP FW_ENG_CONT

; ---------------------------------------------------------------------------------------------------
; paint FBUF into the frame buffer 0x01AE. R6 = frame flags.
; Same layout on both sides: [channel 0-16][row 0-6][R,G,B]. Row 6 is never written (no LEDs; the stock
; effects never write it either). LEDs that an indicator owns (0x85F3, the check every effect uses) are
; skipped, so Caps/Fn-lock/Win-lock/wireless/charge indicators keep showing.
;   Brightness: v' = (v * s + 255) >> 8, s = 255 for a raw frame or level 4 (exact identity), else
; s = 17/68/119/178 for levels 0-3 (k = 2/8/14/21 of 30, as the effects use); 0 stays 0.
; ---------------------------------------------------------------------------------------------------
dm_apply:   MOV R2,#0xFF        ; s = 255: (v * 255 + 255) >> 8 = v exactly
            MOV A,R6
            JB ACC0,ap_go       ; raw frame
            MOV DPTR,#X_BRIGHT
            MOVX A,@DPTR
            CJNE A,#0x04,ap_cmp
ap_cmp:     JNC ap_go           ; level 4 (or a corrupt > 4): s = 255
            MOV DPTR,#ap_tab
            MOVC A,@A+DPTR
            MOV R2,A
ap_go:      MOV R1,#HIGH(X_FRAME)
            MOV R0,#LOW(X_FRAME)
            MOV R5,#0x00        ; channel
ap_ch:      MOV R4,#0x00        ; row
ap_led:     CJNE R4,#0x06,ap_rsv
            SETB C              ; row 6: never written
            SJMP ap_f0
ap_rsv:     MOV A,R4
            MOV R7,A
            LCALL FW_LEDRSV     ; uses A, R6, R7, DPTR; keeps R0-R5
            MOV A,R7
            ADD A,#0xFF         ; C = indicator owns this LED
ap_f0:      MOV F0,C
            MOV R6,#0x03
ap_byte:    MOV A,R0            ; source = destination + (FBUF - X_FRAME): same offset in both buffers
            ADD A,#LOW(FBUF-X_FRAME)
            MOV DPL,A
            MOV A,R1
            ADDC A,#HIGH(FBUF-X_FRAME)
            MOV DPH,A
            MOVX A,@DPTR
            MOV B,R2
            MUL AB
            ADD A,#0xFF
            CLR A
            ADDC A,B            ; (v * s + 255) >> 8
            MOV DPL,R0
            MOV DPH,R1
            JB F0,ap_nw
            MOVX @DPTR,A
ap_nw:      INC DPTR
            MOV R0,DPL
            MOV R1,DPH
            DJNZ R6,ap_byte
            INC R4
            CJNE R4,#0x07,ap_led
            INC R5
            CJNE R5,#0x11,ap_ch
            RET
; ---------------------------------------------------------------------------------------------------
; data   [v1, plus the brightness table]
; ---------------------------------------------------------------------------------------------------
fp_wl:      DB 0x01, 0x09, 0x0C, 0x0D, 0x0E, 0x0F, 0x10, 0x12, 0x13, 0x00
snap_tab:   DB 0x03, 0x72       ; +0x04 battery level 0-15
            DB 0x06, 0xCA       ; +0x05 RF link: bits 0-1 state, bits 2-3 RF chip channel
            DB 0x03, 0x9E       ; +0x06 saved channel (0 = 2.4 GHz, 1-3 = BT 1-3)
            DB 0x03, 0x9F       ; +0x07 wireless_mode
            DB 0x0C, 0x16       ; +0x08 host LED state
            DB 0x03, 0xA0       ; +0x09 Win lock (saved)
            DB 0x03, 0xA1       ; +0x0A key lock (saved)
            DB 0x0B, 0x19       ; +0x0B profile
            DB 0x03, 0x9C       ; +0x0C effect 1-20 (saved)
            DB 0x01, 0x91       ; +0x0D live LED mode
            DB 0x01, 0x92       ; +0x0E colour index
            DB 0x0B, 0x00       ; +0x0F brightness 0-4
            DB 0x0B, 0x18       ; +0x10 speed 0-4
            DB 0x05, 0xBD       ; +0x11 RF status S1 bit 7 (chip awake / link ok)
            DB 0x0E, 0x20       ; +0x12 Firmware+: pending sub-code
            DB 0x0E, 0x21       ; +0x13 Firmware+: last executed sub-code
            DB 0x0E, 0x22       ; +0x14 Firmware+: executed counter
            DB 0x0E, 0x27       ; +0x15 Firmware+: accepted counter
            DB 0x0E, 0x23       ; +0x16 Firmware+: rejected counter
ap_tab:     DB 17, 68, 119, 178 ; brightness 0-3 -> s = 256*k/30 for k = 2, 8, 14, 21 (4: s = 255)
end_a:

; ===================================================================================================
; Section B: 0xAEC0-0xAFFF
; ===================================================================================================
            ORG 0xAEC0

; ---------------------------------------------------------------------------------------------------
; H2: EP0 IN copy, entered by LJMP from 0x99BA (replaces 30 58 36 = JNB bit_2B.0,0x99F3)   [v1]
;     R6:R7 = source address, R5 = byte count (<= 8); FIFO = XRAM 0x1108
; ---------------------------------------------------------------------------------------------------
fp_rd:      JB B2B_0,rd_chk     ; displaced JNB bit_2B.0,0x99F3
            LJMP FW_RD_NB0
rd_chk:     MOV DPTR,#FP_STRM
            MOVX A,@DPTR
            JNZ rd_sb
            LJMP FW_RD_B0       ; original flash (MOVC) copy
rd_sb:      MOV R4,#0x00
rd_loop:    MOV A,R4
            CLR C
            SUBB A,R5
            JNC rd_done
            CLR A
            CJNE R6,#SB_HI,rd_put   ; outside SB -> 0
            CJNE R7,#SB_LEN,rd_cmp  ; C = (R7 < SB_LEN)
rd_cmp:     JNC rd_put
            MOV DPL,R7
            MOV DPH,R6
            MOVX A,@DPTR
rd_put:     MOV R2,A
            MOV A,#0x08
            ADD A,R4
            MOV DPL,A
            MOV DPH,#0x11
            MOV A,R2
            MOVX @DPTR,A
            INC R7
            CJNE R7,#0x00,rd_ni
            INC R6
rd_ni:      INC R4
            SJMP rd_loop
rd_done:    MOV DPTR,#X_SRCPTR  ; leave 0x0BEF:0x0BF0 as the original loop does
            MOV A,R6
            MOVX @DPTR,A
            INC DPTR
            MOV A,R7
            MOVX @DPTR,A
            RET

; ---------------------------------------------------------------------------------------------------
; H5: SET_REPORT data stage for reports other than 5, LJMP from 0x02F1
;     (replaces C3 90 0C = CLR C ; MOV DPTR,#0x0C19 [first 3 of 4 bytes]).
;     USB ISR, once per 8-byte EP0 OUT packet (0x927A: 0x93.4 -> clear it, LCALL 0x0200, then
;     ANL 0x92,#BF / ORL 0x97,#01). The stock code receives a whole report 6 inside one interrupt, polling
;     for every packet (0xACE2) while the tick ISR (LED refresh, key scan; same priority) waits. A
;     well-formed frame transfer is instead taken one packet per interrupt, so the tick ISR is never held
;     up for more than one packet. A transfer is a frame only if wLength = 1032 and its first packet is
;     xx 8D flags tmo 46 2B (flags bits 1-7 zero; xx is the report ID, 06). Every other transfer, 0x8D or not, continues at 0x02F5
;     exactly as on stock firmware.
; ---------------------------------------------------------------------------------------------------
fp_s6:      MOV DPTR,#X_RXCNT   ; bytes received so far; 0 = this is the first packet
            MOVX A,@DPTR
            MOV R6,A
            INC DPTR
            MOVX A,@DPTR
            ORL A,R6
            JNZ s6_data
            MOV DPTR,#RX_LEFT   ; first packet: forget any unfinished frame transfer (A = 0)
            MOVX @DPTR,A
            MOV DPTR,#X_WLEN    ; wLength must be 0x0408
            MOVX A,@DPTR
            CJNE A,#0x04,s6_stock
            INC DPTR
            MOVX A,@DPTR
            CJNE A,#0x08,s6_stock
            MOV DPTR,#EP0_OUT1  ; byte 0 is the report ID (6 for a feature-6 SET_REPORT); not checked
            MOVX A,@DPTR
            CJNE A,#CMD_DM,s6_stock ; command
            INC DPTR
            MOVX A,@DPTR        ; flags: only bit 0 (raw) is defined
            MOV R2,A
            ANL A,#0xFE
            JNZ s6_stock
            INC DPTR
            MOVX A,@DPTR        ; timeout
            MOV R1,A
            INC DPTR
            MOVX A,@DPTR
            CJNE A,#0x46,s6_stock   ; 'F'
            INC DPTR
            MOVX A,@DPTR
            CJNE A,#0x2B,s6_stock   ; '+'
            MOV DPTR,#FR_FLG    ; a frame
            MOV A,R2
            MOVX @DPTR,A
            INC DPTR            ; FR_TMO
            MOV A,R1
            MOVX @DPTR,A
            INC DPTR            ; RX_LEFT = 128 data packets
            MOV A,#0x80
            MOVX @DPTR,A
            MOV DPTR,#X_RXCNT+1 ; received = 8 (hi stays 0): later packets are continuations;
            MOV A,#0x08         ; IRAM 0x08-0x0F and XRAM 0x06DD are never touched
            MOVX @DPTR,A
s6_arm:     ANL SFR_OUTCNT,#0xF0 ; hand the OUT buffer back (first half of 0xACE2); 0x930A does the rest
            ORL SFR_EP0CON,#0x04
            RET
s6_stock:   CLR C               ; displaced
            MOV DPTR,#0x0C19    ; displaced
            LJMP FW_S6_CONT
s6_data:    MOV DPTR,#RX_LEFT
            MOVX A,@DPTR
            JZ s6_stock         ; not a frame transfer: stock path, unchanged
            DEC A
            MOVX @DPTR,A
            MOV R7,A            ; packets still to come after this one (127 .. 0)
            XRL A,#0x7F         ; packet index 0 .. 127
            CJNE A,#FPKT,s6_c
s6_c:       JNC s6_last         ; index >= 45: padding, not stored
            MOV B,#0x08
            MUL AB
            ADD A,#LOW(FBUF)
            MOV R5,A            ; R4:R5 = FBUF + 8 * index (low byte a multiple of 8: no carry below)
            MOV A,B
            ADDC A,#HIGH(FBUF)
            MOV R4,A
            MOV R3,#0x00
s6_cp:      MOV DPL,R3          ; FIFO 0x1100 + i
            MOV DPH,#0x11
            MOVX A,@DPTR
            MOV DPL,R5
            MOV DPH,R4
            MOVX @DPTR,A
            INC R5
            INC R3
            CJNE R3,#0x08,s6_cp
s6_last:    MOV A,R7
            JNZ s6_arm
            MOV DPTR,#X_XSTATE  ; complete: EP0 idle (A = 0), as 0x03BF; none of the stock flash-write
            MOVX @DPTR,A        ; preparation (LED refresh pause, port changes, 0x9694) runs
            MOV DPTR,#FR_RDY
            INC A
            MOVX @DPTR,A        ; the main loop paints it
            MOV DPTR,#DM_NFR
            MOVX A,@DPTR
            INC A
            MOVX @DPTR,A
            LJMP FW_EP0_STS     ; status stage, as every SET_REPORT ends

; ---------------------------------------------------------------------------------------------------
; direct-mode step, main loop (from fp_main), once per pass before the engine call at 0x76E6.
; While direct mode is off and nothing is pending it writes no memory (FR_RDY is read, not written).
; ---------------------------------------------------------------------------------------------------
dm_main:    MOV DPTR,#FR_RDY    ; a complete frame?
            MOV C,EA            ; atomic against the USB ISR (new frame header, leave request)
            CLR EA
            MOVX A,@DPTR
            JZ dm_nofr
            CLR A
            MOVX @DPTR,A        ; take it
            INC DPTR
            MOVX A,@DPTR        ; FR_FLG
            MOV R6,A
            INC DPTR
            MOVX A,@DPTR        ; FR_TMO, 0 = default
            JNZ dm_t1
            MOV A,#DEF_TMO
dm_t1:      MOV R5,A
            MOV DPTR,#X_TICK    ; restart the idle count
            MOVX A,@DPTR
            ANL A,#0x80
            MOV DPTR,#DM_LAST
            MOVX @DPTR,A
            INC DPTR            ; DM_IDLE = 0
            CLR A
            MOVX @DPTR,A
            INC DPTR            ; DM_TMO
            MOV A,R5
            MOVX @DPTR,A
            MOV EA,C
            MOV DPTR,#DM_ACT    ; enter / stay in direct mode: DM_ACT = timeout in force (never 0)
            MOVX @DPTR,A
            JB B20_0,dm_ret     ; lights off: the frame keeps direct mode alive but is not shown
            JB B27_3,dm_ret
            LJMP dm_apply
dm_nofr:    MOV EA,C
            MOV DPTR,#DM_ACT    ; timeout
            MOVX A,@DPTR
            JZ dm_ret
            MOV DPTR,#X_TICK
            MOVX A,@DPTR
            ANL A,#0x80
            MOV R7,A
            MOV DPTR,#DM_LAST
            MOVX A,@DPTR
            XCH A,R7            ; A = bit 7 now, R7 = before
            MOVX @DPTR,A
            XRL A,R7
            RLC A               ; C = a half-period boundary has passed
            INC DPTR            ; DM_IDLE += C
            MOVX A,@DPTR
            ADDC A,#0x00
            MOVX @DPTR,A
            MOV R7,A
            INC DPTR            ; DM_TMO
            MOVX A,@DPTR
            SETB C
            SUBB A,R7           ; borrow <=> idle >= timeout (timeout 0 = leave request)
            JNC dm_ret
dm_rel:     CLR A               ; leave direct mode: the next engine call re-initialises the user's effect
            MOV DPTR,#DM_ACT
            MOVX @DPTR,A
            DEC A
            MOV DPTR,#X_ENGMODE ; 0xFF: "mode changed" -> blank (indicators kept), hold bits cleared, init
            MOVX @DPTR,A
dm_ret:     RET

end_b:
