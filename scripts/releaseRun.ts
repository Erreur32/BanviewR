// The run of release.yml for a tag, as GitHub's API gives it
export interface ReleaseRun {
  head_sha: string;
  status: string;
  conclusion: string | null;
}

// Why a release cannot be published yet, or null. Its last job moves the `latest` image: published before
// that, the app and the agents would announce a version that `docker compose pull` does not give
export function buildNotReady(run: ReleaseRun | undefined, commit: string): string | null {
  if (!run) return 'no run of release.yml for this tag';
  if (run.head_sha !== commit) return `release.yml ran on ${run.head_sha}, the tag is ${commit} here`;
  if (run.status !== 'completed') return `release.yml is not finished (${run.status}): try again once it is green`;
  if (run.conclusion !== 'success') return `release.yml is not green (${run.conclusion})`;
  return null;
}
