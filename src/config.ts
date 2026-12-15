/**
 * Where the source lives, for the links in the app. The GitHub workflows set it from the repository that runs
 * them, so forks link to themselves. Locally, put VITE_REPO_URL in .env.local to see the links.
 */
export const REPO_URL = ((import.meta.env.VITE_REPO_URL as string | undefined) ?? '').replace(/\/$/, '');
export const ISSUES_URL = REPO_URL && `${REPO_URL}/issues/new/choose`;
