// Still grey bars that hold a card's place while the page loads.
export function Skeleton({ lines = 3, heading = true }: { lines?: number; heading?: boolean }) {
  return (
    <div aria-hidden="true" className="ui-card ui-skeleton">
      {heading && <span className="ui-skeleton-bar ui-skeleton-heading" />}
      {Array.from({ length: lines }, (_, index) => (
        <span className="ui-skeleton-bar" key={index} />
      ))}
    </div>
  );
}

// A whole page's placeholder; screen readers hear "Loading" once.
export function SkeletonPage({ cards = 2 }: { cards?: number }) {
  return (
    <div className="ui-skeleton-page" role="status">
      <span className="sr-only">Loading</span>
      <span aria-hidden="true" className="ui-skeleton-bar ui-skeleton-title" />
      {Array.from({ length: cards }, (_, index) => (
        <Skeleton key={index} lines={index === 0 ? 2 : 5} />
      ))}
    </div>
  );
}
