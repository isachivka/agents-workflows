/** A pull request (GitHub) or merge request (GitLab) URL. src/cli.ts has the same rule. */
export const isPrUrl = (v) => /^https?:\/\/\S+\/(pull|merge_requests)\/\d+/.test(String(v));

/** The run's PR: the standard `pr` var, else the first var that holds a PR URL; never any other link. */
export const prUrl = (vars) => {
  if (vars && vars.pr && /^https?:\/\//.test(vars.pr)) return vars.pr;
  return Object.values(vars || {}).find(isPrUrl) || null;
};

/** The project a run works in: the folder in its `project` var, else the repository in its PR URL, without the owner: "web-app". */
export const repoName = (vars) => {
  const folder = String((vars && vars.project) || "").trim().split("/").filter(Boolean).pop();
  if (folder) return folder;
  const m = /([^/]+)\/(?:pull|merge_requests)\/\d+/.exec((prUrl(vars) || "").replace("/-/", "/")); // GitLab: …/api/-/merge_requests/3
  return m ? m[1] : null;
};

/** The parts there are, as one line: "Task · shop". */
export const dotted = (...parts) => parts.filter(Boolean).join(" · ");

/** An issue's page in a tracker (Jira: …/browse/KEY-12). src/cli.ts has the same rule. */
export const isIssueUrl = (v) => /^https?:\/\/\S+\/browse\/[A-Z][A-Z0-9]*-\d+/.test(String(v));

/** The run's issue page: the standard `issue_url` var, else the first var holding an issue link. */
export const issueUrl = (vars) => {
  if (vars && vars.issue_url && /^https?:\/\//.test(vars.issue_url)) return vars.issue_url;
  return Object.values(vars || {}).find(isIssueUrl) || null;
};

/** A Slack thread link. src/cli.ts has the same rule. */
export const isSlackUrl = (v) => /^https:\/\/[\w-]+\.slack\.com\/archives\//.test(String(v));

/** The run's Slack thread: the standard `slack_thread` var, else the first var holding a Slack link. */
export const slackUrl = (vars) => {
  if (vars && vars.slack_thread && /^https?:\/\//.test(vars.slack_thread)) return vars.slack_thread;
  return Object.values(vars || {}).find(isSlackUrl) || null;
};

/** Whose page a link opens: "github", "slack", "jira", or null when its address does not say. */
export function productOf(url) {
  let host;
  try { host = new URL(url).hostname; } catch { return null; }
  if (host === "github.com") return "github";
  if (host.endsWith(".slack.com")) return "slack";
  return host.endsWith(".atlassian.net") || isIssueUrl(url) ? "jira" : null;
}
