import assert from "node:assert/strict";
import { access, readFile, readdir } from "node:fs/promises";
import test from "node:test";

const root = new URL("../", import.meta.url);

test("build contains the finished study group site", async () => {
  const [page, app, layout, styles, clientFiles] = await Promise.all([
    readFile(new URL("app/page.tsx", root), "utf8"),
    readFile(new URL("app/StudyGroupApp.tsx", root), "utf8"),
    readFile(new URL("app/layout.tsx", root), "utf8"),
    readFile(new URL("app/globals.css", root), "utf8"),
    readdir(new URL("dist/client/", root)),
  ]);

  assert.match(page, /<StudyGroupApp \/>/);
  assert.match(app, /博弈论学术研讨会/);
  assert.match(app, /再借 \+200/);
  assert.match(app, /最多同时参与/);
  assert.match(app, /最近五次研讨结果/);
  assert.match(app, /小组码已自动填写，只需输入昵称/);
  assert.match(app, /navigator\.clipboard\.writeText\(inviteUrl\)/);
  assert.doesNotMatch(app, /博弈论学术研讨会：\$\{inviteUrl\}/);
  assert.match(app, /key=\{initialCode \|\| "entry"\}/);
  assert.match(app, /滴勒/);
  assert.match(app, /小瞎/);
  assert.match(app, /大瞎/);
  assert.match(app, /上一手结果已保留/);
  assert.match(app, /Outs 与成牌概率/);
  assert.match(app, /本机精确计算/);
  assert.match(app, /牌局设置/);
  assert.match(app, /最多借几手/);
  assert.match(app, /下一次行动起/);
  assert.match(app, /player-cluster/);
  assert.match(app, /--player-x/);
  assert.match(app, /后手/);
  assert.match(app, /本轮下注/);
  assert.match(app, /hostPanelOpen/);
  assert.match(app, /my-hand-hud/);
  assert.match(app, /开始下一手/);
  assert.doesNotMatch(app, /activeSideTab/);
  assert.match(app, /side-stack-section/);
  assert.match(app, /side-controls-section/);
  assert.match(app, /复制邀请链接/);
  assert.doesNotMatch(app, /className="top-actions"/);
  assert.match(app, /chatMessage \? "has-chat"/);
  assert.match(app, /getConstrainedSeatPositions/);
  assert.match(app, /data-player-id=\{player\.id\}/);
  assert.match(styles, /\.felt-table \{ width: 450px; height: auto; max-width: none;/);
  assert.match(styles, /\.study-stage \{ width: max\(100%, 640px\); height: max\(100%, 280px\);/);
  assert.doesNotMatch(styles, /height: min\(220px, calc\(100dvh - 204px\)\)/);
  assert.match(app, /实时盈亏/);
  assert.match(app, /side-chat/);
  assert.ok(app.indexOf('className="side-stack-section outs-section"') < app.indexOf('className="side-stack-section chat-section"'));
  assert.ok(app.indexOf('className="side-stack-section chat-section"') < app.indexOf('className="side-stack-section ledger-section"'));
  assert.doesNotMatch(app, /handPlayer && player\.id !== meId/);
  assert.doesNotMatch(app, /我的可用筹码/);
  assert.doesNotMatch(app, /本桌参数/);
  assert.match(layout, /学习小组/);
  assert.match(layout, /\/og\.png/);
  assert.ok(clientFiles.includes("og.png"));
  assert.doesNotMatch(`${page}\n${layout}`, /codex-preview|Your site is taking shape|SkeletonPreview/i);
  await access(new URL("dist/server/index.js", root));
});
