import { render } from "preact";
import type { Client } from "../../client.ts";
import { shouldFocusModalFilter } from "../../lib/mobile.ts";
import type { ConfigurationModel, Section } from "./configuration_model.ts";
import { ConfigurationView } from "./configuration_view.tsx";

/** Settings shares the docked Configuration tab's schema, previews and save queue. */
export function showSettings(
  client: Client,
  configuration: ConfigurationModel,
  section: Section,
) {
  configuration.showSection(section);
  if (document.querySelector("dialog.yh-settings[open]")) return;

  const dialog = document.createElement("dialog");
  dialog.className = "yh-settings";
  dialog.setAttribute("aria-label", "Settings");
  dialog.addEventListener("click", (e) => {
    if (e.target === dialog) dialog.close();
  });
  dialog.addEventListener("close", () => {
    // The docked tab may still hold a model subscription.
    void configuration.save();
    render(null, dialog);
    dialog.remove();
  });
  document.body.append(dialog);
  render(
    <div className="sb-wb-tab">
      <ConfigurationView
        client={client}
        configuration={configuration}
        showing
        focusTarget={(el) => {
          if (shouldFocusModalFilter()) el.focus();
          return () => {};
        }}
        onClose={() => dialog.close()}
      />
    </div>,
    dialog,
  );
  dialog.showModal();
}
