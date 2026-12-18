/**
 * DORA metrics from this repository's GitHub data (public REST API):
 *   deployment frequency  successful `ci` runs on main per week (main is deployable after a green run)
 *   lead time for changes  head commit time -> green run finished, median
 *   change failure rate    failed `ci` runs on main / finished `ci` runs on main
 *   time to restore        issues labelled `incident`: opened -> closed, median (fallback: red main run -> next green)
 * Usage: GITHUB_TOKEN=$(gh auth token) tsx tools/dora.ts [owner/repo] > proof/.../dora.md
 */
import { execSync } from 'node:child_process';

interface Run {
  id: number;
  name: string;
  head_branch: string;
  conclusion: string | null;
  status: string;
  created_at: string;
  updated_at: string;
  html_url: string;
  head_commit: { timestamp: string; message: string };
}
interface Issue {
  number: number;
  title: string;
  created_at: string;
  closed_at: string | null;
  pull_request?: unknown;
}

const repo = process.argv[2] ?? process.env.GITHUB_REPOSITORY ?? remoteRepo();
const token = process.env.GITHUB_TOKEN;

function remoteRepo(): string {
  const url = execSync('git remote get-url origin', { encoding: 'utf8' }).trim();
  return url.replace(/^.*github\.com[:/]/, '').replace(/\.git$/, '');
}

async function gh<T>(path: string): Promise<T> {
  const res = await fetch(`https://api.github.com/repos/${repo}${path}`, {
    headers: { accept: 'application/vnd.github+json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
  });
  if (!res.ok) throw new Error(`GitHub ${path} -> ${res.status}`);
  return (await res.json()) as T;
}

const hours = (ms: number) => ms / 3_600_000;
const median = (xs: number[]) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const fmtH = (h: number) => (Number.isNaN(h) ? 'n/a' : h < 1 ? `${Math.round(h * 60)} min` : `${h.toFixed(1)} h`);

/** DORA bands (2023 State of DevOps report), for orientation only. */
function band(metric: string, value: number): string {
  if (Number.isNaN(value)) return '';
  switch (metric) {
    case 'df': return value >= 7 ? 'elite (on demand)' : value >= 1 ? 'high (weekly)' : 'medium';
    case 'lt': return value < 24 ? 'elite (< 1 day)' : value < 168 ? 'high (< 1 week)' : 'medium';
    case 'cfr': return value <= 0.05 ? 'elite (<= 5%)' : value <= 0.1 ? 'high (<= 10%)' : value <= 0.15 ? 'medium (<= 15%)' : 'low';
    default: return value < 1 ? 'elite (< 1 hour)' : value < 24 ? 'high (< 1 day)' : 'medium';
  }
}

async function main(): Promise<void> {
  const { workflow_runs: runs } = await gh<{ workflow_runs: Run[] }>('/actions/runs?per_page=100');
  const ci = runs.filter((r) => r.name === 'ci' && r.status === 'completed');
  const main = ci.filter((r) => r.head_branch === 'main');
  const green = main.filter((r) => r.conclusion === 'success');
  const red = main.filter((r) => r.conclusion === 'failure');

  const times = main.map((r) => Date.parse(r.created_at));
  const spanDays = Math.max(1, (Math.max(...times) - Math.min(...times)) / 86_400_000);
  const deploysPerWeek = (green.length / spanDays) * 7;
  const leadTimes = green.map((r) => hours(Date.parse(r.updated_at) - Date.parse(r.head_commit.timestamp)));
  const cfr = main.length ? red.length / (red.length + green.length) : NaN;

  const issues = (await gh<Issue[]>('/issues?labels=incident&state=all&per_page=100')).filter((i) => !i.pull_request);
  let restore = issues.filter((i) => i.closed_at).map((i) => hours(Date.parse(i.closed_at!) - Date.parse(i.created_at)));
  let restoreSource = `${issues.length} issue(s) labelled \`incident\``;
  if (!restore.length) {
    const sorted = [...ci].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
    restore = sorted
      .filter((r) => r.conclusion === 'failure')
      .map((f) => {
        const fix = sorted.find((r) => r.head_branch === f.head_branch && r.conclusion === 'success' && Date.parse(r.created_at) > Date.parse(f.created_at));
        return fix ? hours(Date.parse(fix.updated_at) - Date.parse(f.updated_at)) : NaN;
      })
      .filter((h) => !Number.isNaN(h));
    restoreSource = 'failed run -> next green run on the same branch (no closed incident issue)';
  }

  const ttr = median(restore);
  const lt = median(leadTimes);
  console.log(`# DORA metrics: ${repo}\n`);
  console.log(`Generated ${new Date().toISOString()} from the GitHub API: ${ci.length} completed \`ci\` runs (${main.length} on main), ${issues.length} incident issue(s).\n`);
  console.log('| Metric | Value | Band | Basis |');
  console.log('|---|---|---|---|');
  console.log(`| Deployment frequency | ${deploysPerWeek.toFixed(1)} per week (${green.length} green main runs over ${spanDays.toFixed(1)} days) | ${band('df', deploysPerWeek)} | green \`ci\` run on main = deployable release |`);
  console.log(`| Lead time for changes | ${fmtH(lt)} (median of ${leadTimes.length}) | ${band('lt', lt)} | commit time -> green run finished |`);
  console.log(`| Change failure rate | ${Number.isNaN(cfr) ? 'n/a' : `${(cfr * 100).toFixed(0)}%`} (${red.length} failed of ${red.length + green.length}) | ${band('cfr', cfr)} | failed \`ci\` runs on main |`);
  console.log(`| Time to restore service | ${fmtH(ttr)} (median of ${restore.length}) | ${band('ttr', ttr)} | ${restoreSource} |`);
  if (issues.length) {
    console.log('\nIncidents:\n');
    for (const i of issues) console.log(`- #${i.number} ${i.title} (opened ${i.created_at}, closed ${i.closed_at ?? 'open'})`);
  }
  const failed = ci.filter((r) => r.conclusion === 'failure');
  if (failed.length) {
    console.log('\nFailed runs:\n');
    for (const r of failed) console.log(`- ${r.head_branch}: ${r.head_commit.message.split('\n')[0]} (${r.html_url})`);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
