interface JsonBlockProps {
  value: unknown;
  emptyLabel?: string;
}

export function JsonBlock({ value, emptyLabel = "—" }: JsonBlockProps) {
  if (value === undefined) {
    return <span className="muted">{emptyLabel}</span>;
  }

  const serialized = JSON.stringify(value, null, 2);

  if (serialized === undefined) {
    return <span className="muted">{emptyLabel}</span>;
  }

  return (
    <pre className="json-block">
      <code>{serialized}</code>
    </pre>
  );
}
