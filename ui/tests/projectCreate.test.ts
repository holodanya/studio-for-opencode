import test from "node:test";
import assert from "node:assert/strict";
import {
  extractFolderBasename,
  joinPreviewPath,
  resolveCreateProjectPlan,
  suggestFolderName,
} from "../src/lib/projectCreate.ts";

test("suggestFolderName produces safe folder names while keeping Cyrillic and spaces", () => {
  assert.equal(suggestFolderName("Клиент: Сайт / v2"), "Клиент- Сайт - v2");
  assert.equal(suggestFolderName("...hidden..."), "hidden");
  assert.equal(suggestFolderName("My App 2026"), "My App 2026");
});

test("joinPreviewPath uses native POSIX or Windows separators", () => {
  assert.equal(joinPreviewPath("/home/user/projects", "demo"), "/home/user/projects/demo");
  assert.equal(joinPreviewPath("/home/user/projects/", "demo"), "/home/user/projects/demo");
  assert.equal(joinPreviewPath("C:\\Projects", "demo"), "C:\\Projects\\demo");
  assert.equal(joinPreviewPath("C:\\Projects\\", "demo"), "C:\\Projects\\demo");
});

test("extractFolderBasename extracts basenames from POSIX and Windows paths", () => {
  assert.equal(extractFolderBasename("/home/user/Desktop/my-site/"), "my-site");
  assert.equal(extractFolderBasename("D:\\Work\\ClientApp\\"), "ClientApp");
  assert.equal(extractFolderBasename("C:\\"), "");
  assert.equal(extractFolderBasename("/"), "");
});

test("resolveCreateProjectPlan keeps project name separate from custom folder directory", () => {
  const plan = resolveCreateProjectPlan({
    name: "Мой Telegram бот",
    projectsRoot: "/home/user/projects",
    customDirectory: "/home/user/Desktop/my-bot",
    usingCustomDirectory: true,
    createSubfolder: false,
    subfolderName: "",
    subfolderTouched: false,
    initGit: false,
  });

  assert.equal(plan.valid, true);
  assert.equal(plan.previewPath, "/home/user/Desktop/my-bot");
  assert.deepEqual(plan.payload, {
    name: "Мой Telegram бот",
    directory: "/home/user/Desktop/my-bot",
    createSubfolder: false,
    initGit: false,
  });
});

test("resolveCreateProjectPlan supports subfolder inside chosen parent with independent name", () => {
  const plan = resolveCreateProjectPlan({
    name: "Landing Page 2026",
    projectsRoot: "/home/user/projects",
    customDirectory: "/home/user/Work",
    usingCustomDirectory: true,
    createSubfolder: true,
    subfolderName: "landing-v2",
    subfolderTouched: true,
    initGit: true,
  });

  assert.equal(plan.valid, true);
  assert.equal(plan.previewPath, "/home/user/Work/landing-v2");
  assert.deepEqual(plan.payload, {
    name: "Landing Page 2026",
    directory: "/home/user/Work",
    createSubfolder: true,
    subfolderName: "landing-v2",
    initGit: true,
  });
});

test("resolveCreateProjectPlan allows separate display name and folder name in default projectsRoot", () => {
  const plan = resolveCreateProjectPlan({
    name: "Сайт для клиента",
    projectsRoot: "/home/user/projects",
    customDirectory: "",
    usingCustomDirectory: false,
    createSubfolder: false,
    subfolderName: "client-site",
    subfolderTouched: true,
    initGit: true,
  });

  assert.equal(plan.valid, true);
  assert.equal(plan.previewPath, "/home/user/projects/client-site");
  assert.deepEqual(plan.payload, {
    name: "Сайт для клиента",
    subfolderName: "client-site",
    initGit: true,
  });
});

test("resolveCreateProjectPlan rejects traversal in subfolder name", () => {
  const plan = resolveCreateProjectPlan({
    name: "Safe Name",
    projectsRoot: "/home/user/projects",
    customDirectory: "/home/user/Work",
    usingCustomDirectory: true,
    createSubfolder: true,
    subfolderName: "../escape",
    subfolderTouched: true,
    initGit: false,
  });

  assert.equal(plan.valid, false);
  assert.match(plan.error || "", /invalid characters/i);
});
