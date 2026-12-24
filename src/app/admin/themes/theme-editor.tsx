"use client";

import Image from "next/image";
import { useState, type FormEvent, type ReactNode } from "react";
import { THEMES, formatDay, seasonStatus, type ChristmasContent, type SeasonSettings, type ThemeId } from "@/lib/season";
import { MessageList } from "../content/message-list";
import { ImagePicker } from "../images/image-picker";

type Props = {
  settings: SeasonSettings;
  canEdit: boolean;
  tagged: string[];
  heroImageUrl: string | null;
  today: string;
};

// The colours shown on each card: main, accent, background, gold.
const SWATCHES: Record<ThemeId, string[]> = {
  default: ["#4a2e2b", "#f3e9de", "#f9f5f0", "#d9822b"],
  christmas: ["#1f3a2e", "#9e2a2b", "#faf7f2", "#b08d57"],
};

const THEME_NOTES: Record<ThemeId, string> = {
  default: "Your everyday dark brown, cream and flame amber.",
  christmas: "Pine, cranberry and gold, with Christmas words and gifts.",
};

type Group = "hero" | "products" | "gifting";

function Card({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  return (
    <section className="settings-card">
      <header className="settings-card-header">
        <h2>{title}</h2>
        <p>{description}</p>
      </header>
      {children}
    </section>
  );
}

function statusText(settings: SeasonSettings, today: string) {
  switch (seasonStatus(settings, today)) {
    case "off": return "Customers see your normal shop.";
    case "waiting": return `Customers see your normal shop. ${THEMES[settings.theme]} starts on ${formatDay(settings.startsOn)}.`;
    case "ended": return `${THEMES[settings.theme]} ended on ${formatDay(settings.endsOn)}. Customers see your normal shop.`;
    case "on": return settings.endsOn
      ? `${THEMES[settings.theme]} is live and ends after ${formatDay(settings.endsOn)}.`
      : `${THEMES[settings.theme]} is live, with no end date.`;
  }
}

export function ThemeEditor({ settings: initial, canEdit, tagged, heroImageUrl, today }: Props) {
  const [settings, setSettings] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const [photo, setPhoto] = useState(heroImageUrl);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const { christmas } = settings;

  const setChristmas = (change: Partial<ChristmasContent>) =>
    setSettings((current) => ({ ...current, christmas: { ...current.christmas, ...change } }));

  async function send(next: SeasonSettings, keepEdits: boolean) {
    if (busy) return;
    setBusy(true);
    setMessage("");
    setError("");
    try {
      const response = await fetch("/api/admin/season", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(next),
      });
      const result = (await response.json()) as SeasonSettings & { error?: string };
      if (!response.ok) throw new Error(result.error || "The seasonal theme could not be saved.");
      // A one-click switch leaves anything still being typed below alone.
      setSettings(keepEdits
        ? { ...settings, theme: result.theme, startsOn: result.startsOn, endsOn: result.endsOn }
        : result);
      setSaved(result);
      setMessage(`${keepEdits ? "Done." : "Saved."} ${statusText(result, today)}`);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "The seasonal theme could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  // Dates that would keep the chosen theme from showing today are cleared.
  function switchTo(theme: ThemeId) {
    const { startsOn, endsOn } = saved;
    void send({
      ...saved,
      theme,
      startsOn: theme === "default" || startsOn > today ? "" : startsOn,
      endsOn: endsOn && endsOn < today ? "" : endsOn,
    }, true);
  }

  function save(event: FormEvent) {
    event.preventDefault();
    // A first day still to come means Christmas should switch itself on then.
    const theme = settings.theme === "default" && settings.startsOn >= today ? "christmas" : settings.theme;
    void send({ ...settings, theme }, false);
  }

  const status = seasonStatus(saved, today);
  const live: ThemeId = status === "on" ? saved.theme : "default";

  const field = <G extends Group>(
    group: G,
    key: Extract<keyof ChristmasContent[G], string>,
    label: string,
    max: number,
    multiline = false,
  ) => {
    const id = `season-${group}-${key}`;
    const props = {
      disabled: !canEdit,
      id,
      maxLength: max,
      onChange: (event: { target: { value: string } }) =>
        setChristmas({ [group]: { ...christmas[group], [key]: event.target.value } }),
      value: String(christmas[group][key]),
    };
    return (
      <div className={`settings-field${multiline ? " settings-field-wide" : ""}`}>
        <label htmlFor={id}>{label}</label>
        {multiline ? <textarea rows={3} {...props} /> : <input {...props} />}
      </div>
    );
  };

  const date = (id: string, label: string, hint: string, value: string, onChange: (value: string) => void) => (
    <div className="settings-field">
      <label htmlFor={id}>{label}</label>
      <input aria-describedby={`${id}-note`} disabled={!canEdit} id={id} onChange={(event) => onChange(event.target.value)} type="date" value={value} />
      <small id={`${id}-note`}>{hint}</small>
    </div>
  );

  return (
    <>
      <section aria-labelledby="themes-title" className="settings-card">
        <header className="settings-card-header">
          <h2 id="themes-title">Choose a theme</h2>
          <p>{statusText(saved, today)}</p>
        </header>
        <div className="theme-cards">
          {(Object.keys(THEMES) as ThemeId[]).map((id) => (
            <div className={id === live ? "theme-card theme-card-live" : "theme-card"} key={id}>
              <span aria-hidden="true" className="theme-swatches">
                {SWATCHES[id].map((colour) => <span key={colour} style={{ background: colour }} />)}
              </span>
              <h3>{THEMES[id]}</h3>
              <p>{THEME_NOTES[id]}</p>
              {id === live ? (
                <strong className="theme-live">Live now</strong>
              ) : canEdit && (
                <button className="settings-button" disabled={busy} onClick={() => switchTo(id)} type="button">
                  {busy ? "Working…" : `Switch to ${THEMES[id]}`}
                </button>
              )}
            </div>
          ))}
        </div>
        {error && <p className="settings-feedback settings-feedback-error" role="alert">{error}</p>}
        {message && <p className="settings-feedback settings-feedback-success" role="status">{message}</p>}
      </section>

      <form className="content-form" onSubmit={save}>
        <Card title="Christmas dates" description="Let Christmas switch on and off by itself, in India time.">
          <div className="settings-form">
            {date("season-start", "First day (optional)", "Christmas switches on by itself that morning.", settings.startsOn, (startsOn) => setSettings({ ...settings, startsOn }))}
            {date("season-end", "Last day (optional)", "Your normal shop returns at midnight after this day.", settings.endsOn, (endsOn) => setSettings({ ...settings, endsOn }))}
            {date("season-order-by", "Last day to order for Christmas", "Shown where you write {date}. Those lines hide when this is empty or has passed.", christmas.orderBy, (orderBy) => setChristmas({ orderBy }))}
            <div className="settings-field">
              <label htmlFor="season-page-title">Christmas gifts page title</label>
              <input disabled={!canEdit} id="season-page-title" maxLength={30} onChange={(event) => setChristmas({ pageTitle: event.target.value })} value={christmas.pageTitle} />
            </div>
          </div>
          <p className="settings-note">
            {tagged.length
              ? `Christmas gifts: ${tagged.join(", ")}.`
              : "No products are marked as Christmas gifts yet, so the Christmas gifts page stays hidden and its buttons open the shop."}
            {" "}To change this, open a product and use the “Christmas gift” tick box.
          </p>
        </Card>

        <Card title="Christmas top bar" description="Replaces your normal top bar messages during the season.">
          <MessageList disabled={!canEdit} idPrefix="season-message" messages={christmas.messages} onChange={(messages) => setChristmas({ messages })} />
        </Card>

        <Card title="Christmas banner" description="The large welcome text at the top of the home page. When it is off, the page opens with the red gifting section.">
          <div className="settings-form">
            <label className="content-toggle settings-field-wide">
              <input
                checked={christmas.hero.visible}
                disabled={!canEdit}
                onChange={(event) => setChristmas({ hero: { ...christmas.hero, visible: event.target.checked } })}
                type="checkbox"
              />
              <span>Show this banner</span>
            </label>
            {field("hero", "label", "Small label", 80)}
            {field("hero", "heading", "Headline", 80)}
            {field("hero", "description", "Text", 300, true)}
            {field("hero", "buttonText", "Main button", 40)}
            {field("hero", "bulkText", "WhatsApp link", 40)}
            {field("hero", "note", "Small note", 100)}
            {field("hero", "badge", "Photo badge", 30)}
            <div className="settings-field settings-field-wide season-photo">
              <span className="season-photo-label">Photo</span>
              {photo ? (
                <Image alt="" height={140} src={photo} unoptimized width={140} />
              ) : (
                <p className="settings-note">No photo chosen, so the banner shows text only.</p>
              )}
              {canEdit && (
                <div className="season-photo-actions">
                  <button className="settings-button-secondary" onClick={() => setPicking(true)} type="button">Choose from Images</button>
                  {photo && (
                    <button
                      className="settings-button-secondary"
                      onClick={() => {
                        setPhoto(null);
                        setChristmas({ hero: { ...christmas.hero, imageId: "", imageAlt: "" } });
                      }}
                      type="button"
                    >
                      Remove photo
                    </button>
                  )}
                </div>
              )}
            </div>
            {christmas.hero.imageId && field("hero", "imageAlt", "Describe the photo (for people who cannot see it)", 160, true)}
          </div>
        </Card>

        <Card title="Christmas products" description="The heading above your products on the home page.">
          <div className="settings-form">
            {field("products", "label", "Small label", 80)}
            {field("products", "heading", "Heading", 120)}
            {field("products", "intro", "Text", 300, true)}
            {field("products", "badge", "Badge on Christmas gifts", 24)}
          </div>
        </Card>

        <Card title="Christmas gifting section" description="The red section above your candles.">
          <div className="settings-form">
            <label className="content-toggle settings-field-wide">
              <input
                checked={christmas.gifting.visible}
                disabled={!canEdit}
                onChange={(event) => setChristmas({ gifting: { ...christmas.gifting, visible: event.target.checked } })}
                type="checkbox"
              />
              <span>Show this section</span>
            </label>
            {field("gifting", "label", "Small label", 80)}
            {field("gifting", "heading", "Heading", 120)}
            {field("gifting", "description", "Text", 400, true)}
            {field("gifting", "buttonText", "Shop button", 40)}
            {field("gifting", "bulkText", "WhatsApp button", 40)}
          </div>
        </Card>

        {error && <p className="settings-feedback settings-feedback-error" role="alert">{error}</p>}
        {message && <p className="settings-feedback settings-feedback-success" role="status">{message}</p>}
        {canEdit && (
          <div className="settings-actions">
            <button className="settings-button" disabled={busy} type="submit">
              {busy ? "Saving…" : "Save Christmas details"}
            </button>
          </div>
        )}
      </form>
      {picking && (
        <ImagePicker
          limit={1}
          onChoose={([image]) => {
            setPhoto(image.url);
            setChristmas({ hero: { ...christmas.hero, imageId: image.id } });
            setPicking(false);
          }}
          onClose={() => setPicking(false)}
          usedIds={[]}
        />
      )}
    </>
  );
}
