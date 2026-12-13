import { describe, it, expect } from "vitest";
import todoPageSource from "../web/app/features/list/TodoPage.tsx?raw";
import createTaskFormSource from "../web/app/features/list/components/CreateTaskForm.tsx?raw";
import editTaskModalSource from "../web/app/components/calendar/EditTaskModal.tsx?raw";
import taskModalSource from "../mobile/src/components/TaskModal.tsx?raw";
import tasksScreenSource from "../mobile/src/screens/TasksScreen.tsx?raw";

describe("Issue #308 smarter field focus & keyboard dismissal", () => {
  it("web: EditTaskModal does not auto-focus the title input on open", () => {
    expect(editTaskModalSource).not.toMatch(/useEffect\(\s*\(\)\s*=>\s*\{\s*inputRef\.current\?\.focus\(\);\s*\},\s*\[todo\.id\]\s*\)/);
    expect(editTaskModalSource).not.toContain("inputRef");
  });

  it("web: TodoPage blurs after plain submit and refocuses on Shift+Enter or Ctrl/Cmd+Enter", () => {
    expect(todoPageSource).toContain("const keepFocusAfterCreateRef = useRef(false);");
    expect(todoPageSource).toMatch(
      /const shouldKeepFocus = keepFocusAfterCreateRef\.current;[\s\S]*?keepFocusAfterCreateRef\.current = false;[\s\S]*?if \(shouldKeepFocus\)[\s\S]*?inputRef\.current\?\.focus\(\);[\s\S]*?else\s*\{\s*inputRef\.current\?\.blur\(\);/
    );
    expect(todoPageSource).toContain("keepFocusAfterCreateRef={keepFocusAfterCreateRef}");
    expect(createTaskFormSource).toMatch(
      /e\.key === "Enter"[\s\S]*?const batchAdd =[\s\S]*?e\.shiftKey \|\| e\.ctrlKey \|\| e\.metaKey[\s\S]*?e\.currentTarget\.value\.trim\(\)\.length > 0;[\s\S]*?keepFocusAfterCreateRef\.current = batchAdd;[\s\S]*?if \(batchAdd\)[\s\S]*?requestSubmit\(\)/
    );
  });

  it("mobile: TaskModal only auto-focuses for new tasks and dismisses keyboard on drag and controls", () => {
    expect(taskModalSource).toContain("autoFocus={!isEditing}");
    expect(taskModalSource).toContain('<ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">');
    expect(taskModalSource).toContain("Keyboard.dismiss()");
  });

  it("mobile: TasksScreen keeps search autoFocus, dismisses keyboard on drag and search close", () => {
    expect(tasksScreenSource).toMatch(/placeholder="Search tasks\.\.\."[\s\S]*?autoFocus/);
    expect(tasksScreenSource).toContain('keyboardDismissMode="on-drag"');
    expect(tasksScreenSource).toContain('keyboardShouldPersistTaps="handled"');
    expect(tasksScreenSource).toMatch(/if \(searchVisible\)\s*\{\s*setSearch\(""\);\s*Keyboard\.dismiss\(\);\s*\}\s*setSearchVisible\(!searchVisible\);/);
  });
});
