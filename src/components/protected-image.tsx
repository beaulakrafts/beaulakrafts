"use client";

import Image, { type ImageProps } from "next/image";

// A product photo that can't be dragged out, saved by right-click or saved by a
// long press on phones. Tapping, swiping, zoom and the alt text still work.
export function ProtectedImage({ className, ...props }: ImageProps) {
  return (
    <Image
      {...props}
      alt={props.alt}
      className={className ? `${className} protected-photo` : "protected-photo"}
      draggable={false}
      onContextMenu={(event) => event.preventDefault()}
    />
  );
}
