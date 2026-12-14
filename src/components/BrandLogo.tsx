/** chobitmail・chobitfile・chobittask と同じ形のロゴ。製品名の部分だけが製品ごとに変わる */
export function BrandLogo({ size = "small" }: { size?: "small" | "large" }) {
  return (
    <div
      className={`brand-logo brand-logo--${size}`}
      role="img"
      aria-label="chobitnote"
    >
      <img src="/favicon.png" alt="" className="brand-logo__icon" />
      <span className="brand-logo__wordmark" aria-hidden="true">
        <span className="brand-logo__chobit">chobit</span>
        <span className="brand-logo__product">note</span>
      </span>
    </div>
  );
}
