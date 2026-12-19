import { expect, test } from "vitest";
import type { ConfigurationModel } from "./configuration_model.ts";
import { controlFor, visibleCategories } from "./options_section.tsx";

test.each([
  [{ type: "string", ui: { font: "editor" } }, "font"],
  [{ type: "string", ui: { font: "code" } }, "font"],
  [{ type: "number", ui: { fontSize: true } }, "fontSize"],
  [{ type: "string", ui: { theme: true } }, "theme"],
  [{ type: "string", ui: { color: true } }, "color"],
  [{ type: "boolean", ui: {} }, "boolean"],
  [{ type: "string", enum: ["a", "b"], ui: {} }, "enum"],
  [{ type: "string", ui: { inputType: "password" } }, "string"],
  [{ type: "number", ui: {} }, "number"],
  [{ type: "object", ui: { layout: true } }, "layout"],
  [{ type: "object", ui: {} }, undefined],
  [{ type: "array", ui: {} }, undefined],
])("%j gets the %s control", (schema, control) => {
  expect(controlFor(schema)).toBe(control);
});

test("a category focuses its settings, search reaches all registered categories", () => {
  const model = {
    index: {
      sortedCategoryNames: ["Editor", "Custom"],
      categoryMap: {
        Editor: [{ path: "links", schema: { ui: { label: "Links" } } }],
        Custom: [{ path: "other", schema: { description: "Favorite color" } }],
      },
    },
  } as unknown as ConfigurationModel;
  const groups = (q: string, category?: string) =>
    visibleCategories(model, q, category).map((g) => g.name);
  expect(groups("")).toEqual(["Editor", "Custom"]);
  expect(groups("", "Editor")).toEqual(["Editor"]);
  expect(groups(" COLOR ", "Editor")).toEqual(["Custom"]);
  expect(groups("custom")).toEqual(["Custom"]);
  expect(groups("other")).toEqual(["Custom"]);
  expect(groups("links", "Custom")).toEqual(["Editor"]);
  expect(groups("missing")).toEqual([]);
});
