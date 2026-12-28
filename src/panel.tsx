import { DialogButton, Field, Focusable, PanelSection, PanelSectionRow, Toggle } from "@decky/ui";
import { ReactNode, useEffect, useState } from "react";
import { FaGamepad, FaTrash } from "react-icons/fa";

import type { HdrController, InactiveReason, Snapshot } from "./controller";
import { describeGame } from "./status";

const NOTICES: Record<InactiveReason, string> = {
  loading: "Loading…",
  "load-failed": "Couldn't load the saved settings. HDR won't be changed.",
  switching: "Waiting for the display…",
  unknown: "Couldn't read the display state. HDR won't be changed.",
  internal: "Steam manages HDR automatically on the built-in display.",
  "internal-no-hdr": "The built-in display doesn't support HDR.",
  "no-hdr": "This display doesn't support HDR.",
  "hdr-unreadable": "Couldn't read Steam's HDR setting. Switching HDR once in Steam's display settings may help.",
};

const ICON_SIZE = 24;
/** Steam's accent blue. */
const OVERRIDE_COLOR = "#1a9fff";

/** How often an open panel looks again, to follow Steam's own HDR toggle. */
const REFRESH = 500;

function useSnapshot(controller: HdrController): Snapshot {
  const [snapshot, setSnapshot] = useState(() => controller.snapshot());
  useEffect(() => {
    let last = "";
    const update = () => {
      const next = controller.snapshot();
      const text = JSON.stringify(next);
      if (text === last) return;
      last = text;
      setSnapshot(next);
    };
    const unsubscribe = controller.subscribe(update);
    const timer = setInterval(update, REFRESH);
    update();
    void controller.refresh();
    return () => {
      clearInterval(timer);
      unsubscribe();
    };
  }, [controller]);
  return snapshot;
}

function GameIcon({ url }: { url: string | undefined }) {
  const [failed, setFailed] = useState(false);
  if (!url || failed) return <FaGamepad size={ICON_SIZE} />;
  return (
    <img
      src={url}
      alt=""
      width={ICON_SIZE}
      height={ICON_SIZE}
      style={{ display: "block", borderRadius: "3px" }}
      onError={() => setFailed(true)}
    />
  );
}

interface GameRowProps {
  icon: string | undefined;
  name: string;
  status?: ReactNode;
  checked: boolean;
  onToggle: (checked: boolean) => void;
  /** Shown as a trash button; only for games with an override. */
  onRemove?: () => void;
}

/** One line: icon, name, HDR switch and trash button. */
function GameRow({ icon, name, status, checked, onToggle, onRemove }: GameRowProps) {
  return (
    <Field
      icon={<GameIcon url={icon} />}
      label={
        <div>
          <div style={{ maxWidth: "140px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {name}
          </div>
          {status && <div style={{ maxWidth: "140px", fontSize: "12px", opacity: 0.8 }}>{status}</div>}
        </div>
      }
      childrenContainerWidth="min"
      inlineWrap="keep-inline"
    >
      <Focusable style={{ display: "flex", alignItems: "center", gap: "8px" }} flow-children="horizontal">
        <Toggle value={checked} onChange={onToggle} />
        {onRemove && (
          <DialogButton
            style={{ width: "32px", minWidth: "32px", height: "28px", padding: 0, display: "flex", alignItems: "center", justifyContent: "center" }}
            onClick={onRemove}
            onOKActionDescription="Remove override"
          >
            <FaTrash />
          </DialogButton>
        )}
      </Focusable>
    </Field>
  );
}

interface PanelProps {
  controller: HdrController;
  getAppName: (appId: string) => string;
  getIconUrl: (appId: string) => string | undefined;
}

export function Panel({ controller, getAppName, getIconUrl }: PanelProps) {
  const s = useSnapshot(controller);
  /** The game whose HDR was just changed while it runs. */
  const [changed, setChanged] = useState<string | null>(null);
  const editable = s.inactive !== "loading" && s.inactive !== "load-failed";
  const running = editable ? s.game : null;
  const overrides = Object.entries(s.profiles)
    .filter(([appId]) => appId !== running?.appId)
    .sort((a, b) => a[1].name.localeCompare(b[1].name));

  const view = running ? describeGame(s) : null;

  return (
    <>
      {s.inactive && (
        <PanelSection>
          <PanelSectionRow>
            <Field focusable description={NOTICES[s.inactive]} />
          </PanelSectionRow>
        </PanelSection>
      )}

      {editable && !running && (
        <PanelSection>
          <PanelSectionRow>
            <Field focusable description="Launch a game to set its HDR." />
          </PanelSectionRow>
        </PanelSection>
      )}

      {running && view && (
        <PanelSection title="Now playing">
          <PanelSectionRow>
            <GameRow
              key={running.appId}
              icon={getIconUrl(running.appId)}
              name={getAppName(running.appId)}
              status={
                <>
                  <span style={view.label === "Override" ? { color: OVERRIDE_COLOR, fontWeight: "bold" } : undefined}>
                    {view.label}
                  </span>
                  {view.detail && ` · ${view.detail}`}
                  {changed === running.appId && !s.inactive && <div>Restart the game if it doesn't pick up the change.</div>}
                </>
              }
              checked={view.checked}
              onToggle={(hdr) => {
                if (s.hdr !== undefined && hdr !== s.hdr) setChanged(running.appId);
                void controller.setProfile(running.appId, hdr, getAppName(running.appId));
              }}
              onRemove={running.profile && (() => void controller.removeProfile(running.appId))}
            />
          </PanelSectionRow>
        </PanelSection>
      )}

      {editable && overrides.length > 0 && (
        <PanelSection title="Overrides">
          {overrides.map(([appId, profile]) => (
            <PanelSectionRow key={appId}>
              <GameRow
                icon={getIconUrl(appId)}
                name={profile.name}
                checked={profile.hdr}
                onToggle={(hdr) => void controller.setProfile(appId, hdr, profile.name)}
                onRemove={() => void controller.removeProfile(appId)}
              />
            </PanelSectionRow>
          ))}
        </PanelSection>
      )}
    </>
  );
}
