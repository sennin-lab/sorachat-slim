import { useState, useEffect } from 'react';

export interface CodeBlockProps {
  code: string;
  language?: string;
}

export function CodeBlock({ code, language = 'text' }: CodeBlockProps) {
  const [copied, setCopied] = useState(false);
  const lines = code.split('\n');

  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(t);
  }, [copied]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
    } catch {
      /* clipboard may be unavailable */
    }
    setCopied(true);
  };

  return (
    <div className="ui-code">
      <div className="ui-code-head">
        <span>{language}</span>
        <button type="button" className={`ui-code-copy${copied ? ' is-done' : ''}`} onClick={copy}>
          {copied ? 'コピー済み' : 'コピー'}
        </button>
      </div>
      <pre>
        {lines.map((line, i) => (
          <span className="ui-code-line" style={{ ['--i' as string]: i }} key={i}>
            <span className="ui-code-ln">{i + 1}</span>
            {line}
            {'\n'}
          </span>
        ))}
      </pre>
    </div>
  );
}
