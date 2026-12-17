"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Sleigh, StarRow } from "@/components/season-art";
import type { ShownMessage } from "@/lib/announcement-messages";

const INTERVAL_MS = 4000;

// Every message stays in the page for screen readers; only sighted visitors see them take turns.
// There is no live region, so a change is never announced.
export function AnnouncementBar({ christmas, messages }: { christmas: boolean; messages: ShownMessage[] }) {
  const [{ active, leaving }, setShown] = useState<{ active: number; leaving: number | null }>({ active: 0, leaving: null });
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [still, setStill] = useState(true);

  function show(next: number) {
    setShown((current) => (current.active === next ? current : { active: next, leaving: current.active }));
  }

  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => {
      setStill(query.matches);
      if (query.matches) setShown({ active: 0, leaving: null });
    };
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  const paused = still || hovered || focused || messages.length < 2;
  useEffect(() => {
    if (paused) return;
    const timer = window.setInterval(
      () => setShown((current) => ({ active: (current.active + 1) % messages.length, leaving: current.active })),
      INTERVAL_MS,
    );
    return () => window.clearInterval(timer);
  }, [paused, messages.length]);

  return (
    <div
      className={christmas ? "announcement christmas-banner" : "announcement"}
      onBlur={() => {
        setFocused(false);
        if (still) show(0);
      }}
      onPointerEnter={(event) => setHovered(event.pointerType === "mouse")}
      onPointerLeave={() => setHovered(false)}
    >
      {christmas && <Sleigh />}
      <ul className="announcement-messages">
        {messages.map(({ text, href, external }, index) => {
          // A focused link has to be visible, so focusing one brings up its message.
          const onFocus = () => {
            setFocused(true);
            show(index);
          };
          return (
            <li className={index === active ? "is-active" : index === leaving ? "is-leaving" : undefined} key={index}>
              {!href ? (
                <span>{text}</span>
              ) : external ? (
                <a href={href} onFocus={onFocus} rel="noopener noreferrer" target="_blank">{text}</a>
              ) : (
                <Link href={href} onFocus={onFocus}>{text}</Link>
              )}
            </li>
          );
        })}
      </ul>
      {christmas && <StarRow />}
    </div>
  );
}
