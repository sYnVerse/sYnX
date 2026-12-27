import { describe, expect, it } from "vitest";
import workflowYaml from "../.github/workflows/mobile-android-preview.yml?raw";
import {
  findMatchingAndroidBuild,
  parseEasBuildOutput,
  parseEasUpdateOutput,
  parseJsonOutput,
  resolveReleaseAction,
} from "../.github/scripts/mobile-eas-release-helpers.mjs";

describe("mobile-eas-release-helpers", () => {
  describe("parseJsonOutput", () => {
    it("parses plain JSON arrays and objects", () => {
      expect(parseJsonOutput('[{"id":"b1"}]')).toEqual([{ id: "b1" }]);
      expect(parseJsonOutput('{"id":"b2"}')).toEqual({ id: "b2" });
    });

    it("extracts JSON when EAS CLI emits leading or trailing notices", () => {
      const noisyArray = "Notice: updating cache\n[{\"id\":\"u1\",\"group\":\"g1\"}]\nDone.";
      expect(parseJsonOutput(noisyArray)).toEqual([{ id: "u1", group: "g1" }]);

      const noisyObj = "Warning: tip\n{\"id\":\"b3\",\"status\":\"FINISHED\"}\n";
      expect(parseJsonOutput(noisyObj)).toEqual({ id: "b3", status: "FINISHED" });
    });

    it("throws on empty or invalid output", () => {
      expect(() => parseJsonOutput("")).toThrow(/Empty/);
      expect(() => parseJsonOutput("no json here")).toThrow(/Failed to parse JSON/);
    });
  });

  describe("findMatchingAndroidBuild", () => {
    it("matches finished builds by runtimeVersion, fingerprintHash, or nested fingerprint.hash", () => {
      const builds = [
        { id: "in-progress", status: "IN_PROGRESS", runtimeVersion: "fp-1" },
        { id: "by-runtime", status: "FINISHED", runtimeVersion: "fp-1" },
        { id: "by-fp-hash", status: "FINISHED", fingerprintHash: "fp-2" },
        { id: "by-nested-fp", status: "FINISHED", fingerprint: { hash: "fp-3" } },
      ];

      expect(findMatchingAndroidBuild(builds, "fp-1")?.id).toBe("by-runtime");
      expect(findMatchingAndroidBuild(builds, "fp-2")?.id).toBe("by-fp-hash");
      expect(findMatchingAndroidBuild(builds, "fp-3")?.id).toBe("by-nested-fp");
      expect(findMatchingAndroidBuild(builds, "fp-missing")).toBeNull();
      expect(findMatchingAndroidBuild([], "fp-1")).toBeNull();
      expect(findMatchingAndroidBuild(builds, "")).toBeNull();
    });
  });

  describe("parseEasUpdateOutput", () => {
    it("extracts the Android group ID from an array of updates", () => {
      const raw = JSON.stringify([
        { id: "upd-ios", group: "grp-ios", platform: "ios", runtimeVersion: "fp-ios" },
        { id: "upd-and", group: "grp-and", platform: "android", runtimeVersion: "fp-and" },
      ]);

      expect(parseEasUpdateOutput(raw, "android")).toEqual({
        updateId: "grp-and",
        groupId: "grp-and",
        runtimeVersion: "fp-and",
        platform: "android",
      });
    });

    it("supports wrapped { updates: [...] } objects and falls back to id when group is absent", () => {
      expect(
        parseEasUpdateOutput({
          updates: [{ id: "upd-only", platform: "android", runtimeVersion: "fp-1" }],
        }),
      ).toEqual({
        updateId: "upd-only",
        groupId: "upd-only",
        runtimeVersion: "fp-1",
        platform: "android",
      });
    });

    it("throws when updates are missing or lack IDs", () => {
      expect(() => parseEasUpdateOutput([])).toThrow(/No updates found/);
      expect(() => parseEasUpdateOutput([{}])).toThrow(/Missing update\/group ID/);
    });
  });

  describe("parseEasBuildOutput", () => {
    it("extracts build metadata from either an object or a single-element array", () => {
      const build = {
        id: "build-123",
        status: "FINISHED",
        runtimeVersion: "fp-abc",
        appVersion: "5.6.1",
        appBuildVersion: 65,
      };

      expect(parseEasBuildOutput(JSON.stringify(build))).toEqual({
        buildId: "build-123",
        status: "FINISHED",
        runtimeVersion: "fp-abc",
        appVersion: "5.6.1",
        appBuildVersion: "65",
      });
      expect(parseEasBuildOutput([build]).buildId).toBe("build-123");
    });

    it("throws when build output is empty or missing id", () => {
      expect(() => parseEasBuildOutput([])).toThrow(/No build found/);
      expect(() => parseEasBuildOutput({ status: "FINISHED" })).toThrow(/Missing build id/);
    });
  });

  describe("resolveReleaseAction", () => {
    it("honors explicit modes and auto-selects based on matchedBuildId", () => {
      expect(resolveReleaseAction({ mode: "ota", matchedBuildId: "" })).toBe("ota");
      expect(resolveReleaseAction({ mode: "apk", matchedBuildId: "build-1" })).toBe("apk");
      expect(resolveReleaseAction({ mode: "auto", matchedBuildId: "build-1" })).toBe("ota");
      expect(resolveReleaseAction({ mode: "auto", matchedBuildId: "" })).toBe("apk");
      expect(resolveReleaseAction()).toBe("apk");
    });
  });

  describe("mobile-android-preview.yml skip guard", () => {
    function extractJobBlock(yamlText: string, jobName: string): string {
      const lines = yamlText.split("\n");
      const startIndex = lines.findIndex((line) => line === `  ${jobName}:`);
      expect(startIndex, `Expected job "${jobName}" in workflow`).toBeGreaterThanOrEqual(0);
      let endIndex = lines.length;
      for (let i = startIndex + 1; i < lines.length; i++) {
        if (/^ {2}[A-Za-z0-9_-]+:\s*$/.test(lines[i])) {
          endIndex = i;
          break;
        }
      }
      return lines.slice(startIndex + 1, endIndex).join("\n");
    }

    function extractJobIf(jobBlock: string): string {
      const match = jobBlock.match(/^ {4}if:\s*(.+)$/m);
      expect(match, "Expected job-level `if:` condition").not.toBeNull();
      return match![1].trim().replace(/^\$\{\{\s*|\s*\}\}$/g, "");
    }

    function evaluateActionsExpression(
      expression: string,
      context: Record<string, unknown>,
    ): unknown {
      type Token =
        | { type: "op"; value: "||" | "&&" | "==" | "!=" | "!" }
        | { type: "punct"; value: "(" | ")" | "," }
        | { type: "string"; value: string }
        | { type: "ident"; value: string };

      const tokens: Token[] = [];
      let i = 0;
      while (i < expression.length) {
        const ch = expression[i];
        if (/\s/.test(ch)) {
          i++;
          continue;
        }
        const two = expression.slice(i, i + 2);
        if (two === "||" || two === "&&" || two === "==" || two === "!=") {
          tokens.push({ type: "op", value: two });
          i += 2;
          continue;
        }
        if (ch === "!") {
          tokens.push({ type: "op", value: "!" });
          i++;
          continue;
        }
        if (ch === "(" || ch === ")" || ch === ",") {
          tokens.push({ type: "punct", value: ch });
          i++;
          continue;
        }
        if (ch === "'") {
          let str = "";
          i++;
          while (i < expression.length) {
            if (expression[i] === "'" && expression[i + 1] === "'") {
              str += "'";
              i += 2;
            } else if (expression[i] === "'") {
              i++;
              break;
            } else {
              str += expression[i++];
            }
          }
          tokens.push({ type: "string", value: str });
          continue;
        }
        const identMatch = expression.slice(i).match(/^[A-Za-z_][A-Za-z0-9_.-]*/);
        if (identMatch) {
          tokens.push({ type: "ident", value: identMatch[0] });
          i += identMatch[0].length;
          continue;
        }
        throw new Error(`Unexpected token at index ${i}: ${expression.slice(i)}`);
      }

      let pos = 0;
      const peek = () => tokens[pos];
      const next = () => tokens[pos++];

      const lookup = (dottedPath: string): unknown => {
        let cur: unknown = context;
        for (const segment of dottedPath.split(".")) {
          if (cur == null || typeof cur !== "object") return undefined;
          cur = (cur as Record<string, unknown>)[segment];
        }
        return cur;
      };

      const parseOr = (): unknown => {
        let left = parseAnd();
        while (peek()?.type === "op" && peek()?.value === "||") {
          next();
          const right = parseAnd();
          left = Boolean(left) || Boolean(right);
        }
        return left;
      };

      const parseAnd = (): unknown => {
        let left = parseEquality();
        while (peek()?.type === "op" && peek()?.value === "&&") {
          next();
          const right = parseEquality();
          left = Boolean(left) && Boolean(right);
        }
        return left;
      };

      const parseEquality = (): unknown => {
        let left = parseUnary();
        while (peek()?.type === "op" && (peek()?.value === "==" || peek()?.value === "!=")) {
          const op = next().value;
          const right = parseUnary();
          const normLeft = typeof left === "string" ? left.toLowerCase() : (left ?? "");
          const normRight = typeof right === "string" ? right.toLowerCase() : (right ?? "");
          left = op === "==" ? normLeft === normRight : normLeft !== normRight;
        }
        return left;
      };

      const parseUnary = (): unknown => {
        if (peek()?.type === "op" && peek()?.value === "!") {
          next();
          return !parseUnary();
        }
        return parsePrimary();
      };

      const parsePrimary = (): unknown => {
        const tok = next();
        if (!tok) throw new Error("Unexpected end of expression");
        if (tok.type === "string") return tok.value;
        if (tok.type === "punct" && tok.value === "(") {
          const inner = parseOr();
          const close = next();
          if (!close || close.type !== "punct" || close.value !== ")") {
            throw new Error("Expected closing parenthesis");
          }
          return inner;
        }
        if (tok.type === "ident") {
          if (peek()?.type === "punct" && peek()?.value === "(") {
            next();
            const args: unknown[] = [];
            if (!(peek()?.type === "punct" && peek()?.value === ")")) {
              args.push(parseOr());
              while (peek()?.type === "punct" && peek()?.value === ",") {
                next();
                args.push(parseOr());
              }
            }
            const close = next();
            if (!close || close.type !== "punct" || close.value !== ")") {
              throw new Error(`Expected closing parenthesis for ${tok.value}()`);
            }
            if (tok.value.toLowerCase() === "contains") {
              const haystack = String(args[0] ?? "").toLowerCase();
              const needle = String(args[1] ?? "").toLowerCase();
              return haystack.includes(needle);
            }
            throw new Error(`Unsupported function: ${tok.value}`);
          }
          return lookup(tok.value);
        }
        throw new Error(`Unexpected token: ${JSON.stringify(tok)}`);
      };

      const result = parseOr();
      if (pos !== tokens.length) {
        throw new Error(`Trailing tokens in expression: ${JSON.stringify(tokens.slice(pos))}`);
      }
      return result;
    }

    it("skips push events with [eas skip] or [skip eas] (case-insensitive) and allows workflow_dispatch", () => {
      const releaseIf = extractJobIf(extractJobBlock(workflowYaml, "release"));

      const shouldRun = (eventName: string, message: string | null) =>
        Boolean(
          evaluateActionsExpression(releaseIf, {
            github: {
              event_name: eventName,
              event: {
                head_commit: message === null ? null : { message },
              },
            },
          }),
        );

      expect(shouldRun("push", "chore: update docs [eas skip]")).toBe(false);
      expect(shouldRun("push", "chore: update docs [EAS SKIP]")).toBe(false);
      expect(shouldRun("push", "fix(mobile): tweak [skip eas]")).toBe(false);
      expect(shouldRun("push", "feat: multi-line\n\n[Skip Eas]")).toBe(false);
      expect(shouldRun("push", "fix(mobile): ship normal update")).toBe(true);
      expect(shouldRun("push", null)).toBe(true);

      expect(shouldRun("workflow_dispatch", "chore: manual run [eas skip]")).toBe(true);
      expect(shouldRun("workflow_dispatch", "chore: manual run [skip eas]")).toBe(true);
      expect(shouldRun("workflow_dispatch", null)).toBe(true);
    });

    it("skips post_publish automatically when release is skipped", () => {
      const postPublishBlock = extractJobBlock(workflowYaml, "post_publish");
      const postPublishIf = extractJobIf(postPublishBlock);

      expect(postPublishBlock).toMatch(/^ {4}needs:\n {6}- release$/m);
      expect(postPublishIf).not.toMatch(/\b(always|skipped|failure)\s*\(/i);
    });
  });
});
