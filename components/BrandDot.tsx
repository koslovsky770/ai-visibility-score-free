/** The brand's signature dot (drifts slowly between the brand blues/violets). */
export default function BrandDot({ className = "h-3 w-3" }: { className?: string }) {
  return <span aria-hidden className={`brand-dot ${className}`} />;
}
