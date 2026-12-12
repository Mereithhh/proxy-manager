export function BrandMark({ size = 30 }: { size?: number }) {
  return (
    <span
      className="brand-mark"
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.34),
      }}
      aria-hidden="true"
    >
      <svg
        width={Math.round(size * 0.58)}
        height={Math.round(size * 0.58)}
        viewBox="0 0 24 24"
        fill="none"
      >
        <path
          d="M5 17C5 11.5 9 12 12 12C15 12 19 12.5 19 7"
          stroke="currentColor"
          strokeWidth="2.4"
          strokeLinecap="round"
        />
        <path
          d="M12 12C15 12 17 14 18.2 16.2"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeOpacity="0.6"
        />
        <circle cx="5" cy="17" r="2.6" fill="currentColor" />
        <circle cx="19" cy="7" r="2.6" fill="currentColor" />
        <circle cx="18.6" cy="17" r="2.1" fill="currentColor" fillOpacity="0.65" />
      </svg>
    </span>
  );
}
