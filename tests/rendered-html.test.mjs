import assert from "node:assert/strict";
import { access, readFile, readdir } from "node:fs/promises";
import test from "node:test";

const root = new URL("../", import.meta.url);

test("build contains the finished study group site", async () => {
  const [page, app, layout, clientFiles] = await Promise.all([
    readFile(new URL("app/page.tsx", root), "utf8"),
    readFile(new URL("app/StudyGroupApp.tsx", root), "utf8"),
    readFile(new URL("app/layout.tsx", root), "utf8"),
    readdir(new URL("dist/client/", root)),
  ]);

  assert.match(page, /<StudyGroupApp \/>/);
  assert.match(app, /博弈论学术研讨会/);
  assert.match(app, /再借一手/);
  assert.match(app, /最多同时参与/);
  assert.match(app, /最近五次研讨结果/);
  assert.match(app, /小组码已自动填写，只需输入昵称/);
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
  assert.match(layout, /学习小组/);
  assert.match(layout, /\/og\.png/);
  assert.ok(clientFiles.includes("og.png"));
  assert.doesNotMatch(`${page}\n${layout}`, /codex-preview|Your site is taking shape|SkeletonPreview/i);
  await access(new URL("dist/server/index.js", root));
});
