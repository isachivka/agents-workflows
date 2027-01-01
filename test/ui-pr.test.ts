import { test } from "node:test";
import assert from "node:assert/strict";

// plain browser JavaScript, no types: loaded by URL so tsc does not ask for declarations
const P: any = await import(new URL("../ui/pr.js", import.meta.url).href);

test("prUrl: the pr var first, else a PR-shaped var, never another link", () => {
  assert.equal(P.prUrl({ pr: "https://github.com/o/r/pull/1", thread: "https://chat.example/x" }), "https://github.com/o/r/pull/1");
  assert.equal(P.prUrl({ thread: "https://chat.example/archives/C1/p2", pull_request: "https://github.com/o/r/pull/9" }), "https://github.com/o/r/pull/9");
  assert.equal(P.prUrl({ mr: "https://gitlab.example/g/p/-/merge_requests/3" }), "https://gitlab.example/g/p/-/merge_requests/3");
  assert.equal(P.prUrl({ thread: "https://chat.example/archives/C1/p2", wave: "61" }), null);
  assert.equal(P.prUrl({}), null);
});

test("repoName: the repository from the PR URL, without its owner", () => {
  assert.equal(P.repoName({ pr: "https://github.com/acme/web-app/pull/12" }), "web-app");
  assert.equal(P.repoName({ mr: "https://gitlab.example/g/sub/api/-/merge_requests/3" }), "api");
  assert.equal(P.repoName({ thread: "https://chat.example/x" }), null);
});

test("repoName: the project's own folder comes first; a worktree's is the branch, never the project", () => {
  assert.equal(P.repoName({ project: "/home/me/code/shop" }), "shop");
  assert.equal(P.repoName({ project: "~/code/shop/" }), "shop");
  assert.equal(P.repoName({ project: "/home/me/code/shop", pr: "https://github.com/acme/web-app/pull/12" }), "shop");
  for (const project of ["", " ", "/"]) assert.equal(P.repoName({ project, pr: "https://github.com/acme/web-app/pull/12" }), "web-app");
  assert.equal(P.repoName({ worktree: "/home/me/code/shop/.worktrees/csv-export" }), null);
  assert.equal(P.repoName(undefined), null);
});

test("dotted: the parts there are, with a dot only between two", () => {
  assert.equal(P.dotted("Task", "shop"), "Task · shop");
  assert.equal(P.dotted(null, "shop"), "shop");
  assert.equal(P.dotted("Task", null), "Task");
  assert.equal(P.dotted(undefined, ""), "");
});

test("slackUrl: the slack_thread var first, else a Slack-thread-shaped var", () => {
  assert.equal(P.slackUrl({ slack_thread: "https://acme.slack.com/archives/C1/p2" }), "https://acme.slack.com/archives/C1/p2");
  assert.equal(P.slackUrl({ thread: "https://acme.slack.com/archives/C1/p2?thread_ts=1.2" }), "https://acme.slack.com/archives/C1/p2?thread_ts=1.2");
  assert.equal(P.slackUrl({ pr: "https://github.com/o/r/pull/1" }), null);
});

test("issueUrl: the issue_url var first, else a tracker-issue-shaped var; nothing else", () => {
  assert.equal(P.issueUrl({ issue: "AB-1", issue_url: "https://acme.example.net/browse/AB-1" }), "https://acme.example.net/browse/AB-1");
  assert.equal(P.issueUrl({ ticket: "https://acme.example.net/browse/AB-12?focus=1" }), "https://acme.example.net/browse/AB-12?focus=1");
  assert.equal(P.issueUrl({ issue: "AB-1", pr: "https://github.com/o/r/pull/1" }), null);
});

test("productOf: whose page a link opens, null when it cannot be told", () => {
  assert.equal(P.productOf("https://github.com/o/r/pull/1"), "github");
  assert.equal(P.productOf("https://acme.slack.com/archives/C1/p2"), "slack");
  assert.equal(P.productOf("https://acme.atlassian.net/browse/AB-1"), "jira");
  assert.equal(P.productOf("https://jira.example.net/browse/AB-1"), "jira");
  assert.equal(P.productOf("https://gitlab.example/g/p/-/merge_requests/3"), null);
  assert.equal(P.productOf("https://notgithub.com/o/r"), null);
  assert.equal(P.productOf("nonsense"), null);
});
