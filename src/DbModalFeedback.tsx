export function DbErrorBanner({ message }: { message?: string | null }) {
  if (!message) return null;
  return (
    <div className="warning-box" role="alert">
      {message}
    </div>
  );
}

export function DbEmptyHint({ message }: { message: string }) {
  return <p className="muted">{message}</p>;
}
