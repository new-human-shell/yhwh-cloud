import { Button, Icon } from "@silverbulletmd/silverbullet/ui";
import { useEffect, useRef, useState } from "preact/hooks";
import {
  CONFIG_PAGE,
  CONFIG_PATH,
} from "../../config_management/config_page.ts";
import { openRef } from "../shared/action.ts";
import { BlockNote } from "../shared/block_ui.tsx";
import { useNarrow } from "../shared/section_sidebar.tsx";
import { useModel } from "../shared/use_model.ts";
import { readOnlyNote } from "../shared/write_access.ts";
import type { TabProps } from "../tab.ts";
import type { Section } from "./configuration_model.ts";
import { KeyBindingsSection } from "./key_bindings_section.tsx";
import { OptionsSection, visibleCategories } from "./options_section.tsx";
import { CloudSection } from "./cloud_section.tsx";
import { SettingsNav } from "./settings_nav.tsx";

const READ_ONLY_NOTE =
  "This box is read-only. You can inspect settings and hotkeys here.";

const PLACEHOLDERS: Record<Section, string> = {
  configuration: "Filter options",
  keyBindings: "Filter commands",
};

function plural(n: number, one: string, many: string): string {
  return `${n.toLocaleString()} ${n === 1 ? one : many}`;
}

export function ConfigurationView({
  client,
  configuration: model,
  focusTarget,
  showing,
  onClose,
}: Pick<TabProps, "client" | "configuration" | "focusTarget" | "showing"> & {
  onClose?: () => void;
}) {
  useModel(model);
  const [phrases, setPhrases] = useState<Record<Section, string>>({
    configuration: "",
    keyBindings: "",
  });
  const [category, setCategory] = useState<string>();
  const [detail, setDetail] = useState(model.section === "keyBindings");
  const filterInput = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const narrow = useNarrow(root);

  useEffect(() => {
    const el = filterInput.current;
    return el ? focusTarget(el) : undefined;
  }, [focusTarget]);

  // A field still being typed in is saved when the tab is left
  useEffect(() => {
    if (!showing) void model.save();
  }, [showing]);

  const { section, index, source } = model;
  const phrase = phrases[section];
  const note = source && readOnlyNote(source.access, READ_ONLY_NOTE);
  // Edits that a broken block or a failed save keeps from being saved
  const stuck =
    model.dirty &&
    !model.saving &&
    !!(model.managedBlockError || model.saveError);

  const pages = Array.from(
    new Set([
      "Box",
      ...index.sortedCategoryNames.filter((name) => name !== "Sync"),
      "Sync",
      "Publish",
    ]),
  );
  const selected = category && pages.includes(category) ? category : undefined;
  const phone = narrow && !!onClose;
  const home = phone && !detail && !phrase.trim();
  const query = phrase.trim().toLowerCase();
  const cloud =
    section === "configuration" &&
    !query &&
    (selected === "Box" || selected === "Publish" || selected === "Sync")
      ? selected
      : undefined;
  const cloudSearch =
    query && section === "configuration"
      ? [
          ["Box", "box switch genesis exodus samuel git history"],
          ["Sync", "sync server copy webdav offline"],
          ["Publish", "publish share note link"],
        ].filter(([, words]) => words.includes(query))
      : [];
  const choose = (section: Section, name?: string) => {
    model.showSection(section);
    setCategory(name);
    setDetail(true);
    setPhrases((p) => ({ ...p, [section]: "" }));
    if (body.current) body.current.scrollTop = 0;
  };

  const navigation = (
    <SettingsNav
      categories={pages}
      category={phrase.trim() ? undefined : selected}
      hotkeys={section === "keyBindings"}
      narrow={narrow && !phone}
      phone={phone}
      select={(name) => choose("configuration", name)}
      showHotkeys={() => choose("keyBindings")}
      run={(command) => {
        onClose?.();
        void client.runCommandByName(command);
      }}
    />
  );
  const groups = visibleCategories(model, phrase, selected);
  const fields = groups.flatMap((group) => group.fields);
  const modifiedCount = fields.filter((f) => model.isModified(f.path)).length;
  const commandNames =
    section === "keyBindings"
      ? Object.values(source?.commands ?? {})
          .filter((c) => !c.hide && c.name.toLowerCase().includes(query))
          .map((c) => c.name)
          .sort()
      : [];
  const reboundCount = commandNames.filter((name) =>
    model.isBindingModified(name),
  ).length;
  const unsaved = model.unsavedCount;

  return (
    <div className="sb-workbench sb-wb-configuration" ref={root}>
      <div className="sb-wb-cfg-layout">
        {!narrow && navigation}
        <div className="sb-wb-cfg-main">
          <div className="yh-settings-bar">
            {phone && !home && (
              <button
                type="button"
                class="yh-settings-close yh-settings-back"
                aria-label="Back to settings"
                onClick={() => {
                  choose("configuration");
                  setDetail(false);
                }}
              >
                <Icon name="chevron-left" size={22} />
              </button>
            )}
            {narrow && !phone && navigation}
            <label className="yh-settings-filter">
              <Icon name="search" size={16} />
              <input
                ref={filterInput}
                type="search"
                className="sb-wb-filter"
                placeholder={
                  section === "keyBindings"
                    ? "Search commands"
                    : "Search all settings"
                }
                aria-label={PLACEHOLDERS[section]}
                autocapitalize="off"
                autocorrect="off"
                spellcheck={false}
                value={phrase}
                onInput={(e) => {
                  const value = e.currentTarget.value;
                  if (body.current) body.current.scrollTop = 0;
                  setPhrases((p) => ({ ...p, [section]: value }));
                }}
              />
            </label>
            {onClose && (
              <button
                type="button"
                className="yh-settings-close"
                onClick={onClose}
                aria-label="Close settings"
                title="Close settings (Esc)"
              >
                <Icon name="x" size={20} />
              </button>
            )}
          </div>
          {note && model.ready && <BlockNote>{note}</BlockNote>}
          {model.managedBlockError && (
            <div className="sb-wb-cfg-error">{model.managedBlockError}</div>
          )}
          {model.loadError && (
            <div className="sb-wb-cfg-error">{model.loadError}</div>
          )}
          {model.saveError && (
            <div className="sb-wb-cfg-error">{model.saveError}</div>
          )}
          {stuck && (
            <div className="sb-wb-cfg-unsaved">
              <span>
                {plural(unsaved, "change isn't", "changes aren't")} saved
                {model.managedBlockError
                  ? `; ${unsaved === 1 ? "it" : "they"} will be once the block is fixed.`
                  : "."}
              </span>
              {!model.managedBlockError && (
                <Button onClick={() => void model.save()}>Retry</Button>
              )}
              <Button onClick={() => model.discard()}>Discard</Button>
            </div>
          )}
          {home && navigation}
          <div className="sb-workbench-body" ref={body} hidden={home}>
            {!model.ready ? (
              model.loadError ? null : (
                <BlockNote>Loading…</BlockNote>
              )
            ) : section === "configuration" ? (
              <>
                {cloud && (
                  <CloudSection
                    client={client}
                    page={cloud}
                    onClose={onClose}
                  />
                )}
                {cloudSearch.length > 0 && (
                  <div class="yh-cloud-section">
                    <div class="yh-actions">
                      {cloudSearch.map(([page]) => (
                        <Button
                          key={page}
                          onClick={() => choose("configuration", page)}
                        >
                          {page}
                          <Icon name="chevron-right" size={14} />
                        </Button>
                      ))}
                    </div>
                  </div>
                )}
                {((!cloud && !cloudSearch.length) || groups.length > 0) && (
                  <OptionsSection
                    categories={groups}
                    client={client}
                    model={model}
                    showing={showing}
                    hideHeader={!!cloud}
                  />
                )}
              </>
            ) : (
              <KeyBindingsSection
                onClose={onClose}
                client={client}
                model={model}
                names={commandNames}
                showing={showing}
              />
            )}
          </div>
          <div
            className="sb-wb-footer"
            hidden={
              home || ((!!cloud || cloudSearch.length > 0) && !fields.length)
            }
          >
            <span>
              {section === "configuration"
                ? plural(fields.length, "option", "options")
                : plural(commandNames.length, "command", "commands")}
            </span>
            <span>
              {section === "configuration"
                ? `${modifiedCount.toLocaleString()} modified`
                : `${reboundCount.toLocaleString()} rebound`}
            </span>
            {model.saving && <span role="status">Saving…</span>}
            <span className="sb-wb-cfg-saved-to">
              Edit{" "}
              <a
                href="#"
                onClick={(e) => {
                  e.preventDefault();
                  onClose?.();
                  void openRef(client, { path: CONFIG_PATH });
                }}
              >
                {CONFIG_PAGE}
              </a>
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
