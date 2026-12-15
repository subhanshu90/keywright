; ===================================================================================================
; Firmware+ add-on for the Portronics Hydra 10 (Sinowealth SH68F90A / BYK916, 8051), layout version 1
;
;   GET feature 6 with pending cmd 0x8A   -> status block instead of flash
;   SET feature 5 [05 8B sub ..]          -> queue one whitelisted system function (sub-code)
;   main-loop hook                        -> runs the queued function through fn_system_function 0x34F8
;
; Code lives in flash sector 0x58 (0xB000-0xB1FF): all 0x00 (= erased on this chip), never referenced,
; and outside the range the firmware's own IAP guards allow (erase 0x59-0x77, program 0x5A+).
; Private XRAM 0x0E00-0x0E27: above the highest firmware variable (0x0C4E), zeroed by the C51 start-up.
;
; Register rules:
;   * fp_get / fp_set5 run inside the USB ISR (vector 0x3B -> A72C saves ACC,B,DPTR,PSW,R0-R7) in
;     handlers that are reached by an indirect call (?C?ICALL 0x70D5) or that already clobber
;     A,DPTR,R0,R4-R7, so they may use A, B, DPTR, R0-R7 and C freely (bank 0, PSW is 0 in the ISR).
;   * fp_rd replaces the tail of 0x99A8 (called directly from 0x9AB7). It only touches registers that
;     0x99A8/0x9AB7 already clobber: A, C, DPTR, R2, R4, R6, R7 (R5 is read only).
;   * fp_main runs in the main loop between LCALL 0xAE63 and LCALL 0x0441; no register is live there.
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
FP_VER      EQU 0x01
NSNAP       EQU 19              ; XRAM fields copied by the table loop (offsets 0x04-0x16)

DPL         EQU 0x82
DPH         EQU 0x83
EA          EQU 0xAF            ; IE.7
ACC0        EQU 0xE0
B24_2       EQU 0x22            ; bit 24.2: 1 = key released, 0 = pressed (set by 0x6D1F per event)
B2B_0       EQU 0x58            ; bit 2B.0: selects the 0x99BD branch of the EP0 copy routine
B29_3       EQU 0x4B            ; bit 29.3: boot animation pending
B26_1       EQU 0x31            ; bit 26.1: force LED engine re-init
B20_0       EQU 0x00            ; bit 20.0: backlight off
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
FW_SCAN     EQU 0xAE63          ; scan_process_if_ready (displaced LCALL)
FW_SYSFN    EQU 0x34F8          ; fn_system_function (sub-code in XRAM 0x0AFC)
X_SUB       EQU 0x0AFC          ; key-entry sub-code byte read by 0x34F8
EP0_IN1     EQU 0x1109          ; EP0 IN FIFO byte 1 (byte 0 = report ID 6, already written at 0x2736)
EP0_OUT1    EQU 0x1101          ; EP0 OUT FIFO byte 1 (byte 0 = report ID)
X_XADDR     EQU 0x0C1A          ; EP0 IN stream source address hi:lo
X_XLEN      EQU 0x0C0F          ; EP0 IN stream remaining length hi:lo
X_XSTATE    EQU 0x0C1E          ; EP0 state (1 = more IN data follows)
X_SRCPTR    EQU 0x0BEF          ; 0x99A8's source pointer copy (overlay local)

            ORG 0xB000
fp_tag:     DB "FW+", FP_VER    ; marker, readable with cmd 0x84 at 0xB000 (never executed)

; ---------------------------------------------------------------------------------------------------
; H1: GET feature 6, entered by LJMP from 0x2739 (replaces 78 09 E6 = MOV R0,#9 ; MOV A,@R0)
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
; status snapshot (USB ISR context)
; ---------------------------------------------------------------------------------------------------
fp_snap:    MOV DPTR,#SB
            MOV A,#0x46         ; 'F'
            MOVX @DPTR,A
            INC DPTR
            MOV A,#0x2B         ; '+'
            MOVX @DPTR,A
            INC DPTR
            MOV A,#FP_VER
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
            INC DPTR            ; SB + 0x18: flag byte
            CLR A
            MOV C,F8_5
            MOV ACC0,C
            MOV C,F8_7
            MOV 0xE1,C
            MOV C,B20_0
            MOV 0xE2,C
            MOV C,B27_5
            MOV 0xE3,C
            MOV C,B25_6
            MOV 0xE4,C
            MOV C,B25_5
            MOV 0xE5,C
            MOV C,B29_5
            MOV 0xE6,C
            MOV C,B28_5
            MOV 0xE7,C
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
            INC DPTR            ; SB + 0x1E, 0x1F reserved
            CLR A
            MOVX @DPTR,A
            INC DPTR
            MOVX @DPTR,A
            RET

; ---------------------------------------------------------------------------------------------------
; H2: EP0 IN copy, entered by LJMP from 0x99BA (replaces 30 58 36 = JNB bit_2B.0,0x99F3)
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
; H3: SET feature 5, entered by LJMP from 0x02BD (replaces ED 64 05 = MOV A,R5 ; XRL A,#5)
;     R5 = OUT byte 0 (report ID); bytes 0x75/0xA5/0x5A were already handled before 0x02BD
; ---------------------------------------------------------------------------------------------------
fp_set5:    MOV A,R5            ; displaced
            XRL A,#0x05         ; displaced
            JNZ s5_back         ; not report 5: original path (A != 0 -> LJMP 0x0433)
            MOV DPTR,#EP0_OUT1
            MOVX A,@DPTR        ; command byte
            CJNE A,#0x8B,s5_back0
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
            LJMP FW_SET_DONE    ; ACK like 0xA5/0x5A; IRAM 0x08-0x0F (pending GET cmd) untouched
s5_back0:   CLR A               ; report 5, other cmd: A = 0 so 0x02C0 takes JZ 0x02C5 (store cmd)
s5_back:    LJMP FW_SET5_JZ

; ---------------------------------------------------------------------------------------------------
; H4: main loop, LCALL from 0x76E3 (replaces 12 AE 63 = LCALL 0xAE63)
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
m_done:     RET

; ---------------------------------------------------------------------------------------------------
; data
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
fp_end:
