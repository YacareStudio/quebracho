import { describe, expect, it } from 'vitest';
import { getLspLanguageId, pathToFileUri, uriKey } from '../lsp/client';

describe('pathToFileUri / uriKey', () => {
  it('builds file URIs for POSIX and Windows paths', () => {
    expect(pathToFileUri('/home/u/my app/a.ts')).toBe('file:///home/u/my%20app/a.ts');
    expect(pathToFileUri('C:\\Users\\u\\a.ts')).toBe('file:///C:/Users/u/a.ts');
  });

  it('matches URIs encoded differently by servers and Monaco', () => {
    // vscode-uri style: lower-case drive, encoded colon.
    expect(uriKey('file:///c%3A/Users/u/a.ts')).toBe(uriKey(pathToFileUri('C:\\Users\\u\\a.ts')));
    // Next.js route groups and spaces.
    expect(uriKey('file:///home/u/app/%28grupo%29/page.tsx')).toBe(
      uriKey(pathToFileUri('/home/u/app/(grupo)/page.tsx')),
    );
  });

  it('maps extensions to LSP language ids', () => {
    expect(getLspLanguageId('a.tsx')).toBe('typescriptreact');
    expect(getLspLanguageId('a.mjs')).toBe('javascript');
    expect(getLspLanguageId('a.css')).toBeNull();
  });
});
