// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, test, vi } from "vitest";
import { SettingsNav } from "./settings_nav.tsx";

afterEach(() => {
  render(null, document.body);
});

test.each([false, true])(
  "extensions, hotkeys and tools stay reachable (narrow=%s)",
  async (narrow) => {
    const props = {
      categories: ["Appearance", "Custom"],
      category: "Appearance",
      narrow,
      hotkeys: false,
      select: vi.fn(),
      showHotkeys: vi.fn(),
      run: vi.fn(),
    };
    await act(() => render(h(SettingsNav, props), document.body));
    const choose = (name: string) => {
      if (narrow) {
        const select = document.querySelector("select")!;
        select.selectedIndex = Array.from(select.options).findIndex(
          (option) => option.text === name,
        );
        select.dispatchEvent(new Event("change"));
      } else {
        const button = Array.from(document.querySelectorAll("button")).find(
          (button) => button.textContent?.trim() === name,
        );
        button!.click();
      }
    };
    choose("Custom");
    expect(props.select).toHaveBeenCalledWith("Custom");
    choose("Hotkeys");
    expect(props.showHotkeys).toHaveBeenCalled();
    choose("Libraries");
    expect(props.run).toHaveBeenCalledWith("Library: Manager");
  },
);
