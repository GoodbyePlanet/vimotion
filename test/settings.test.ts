import { DEFAULTS, isExcluded, normalize } from '../src/settings/schema';

describe('settings', () => {
  test('normalize fills defaults', () => {
    expect(normalize(undefined)).toEqual(DEFAULTS);
  });
  test('normalize clamps and rejects bad values', () => {
    const s = normalize({ tabWidth: 99, timeoutlen: 'x', startMode: 'visual', enabled: 'yes' });

    expect(s.tabWidth).toBe(16);
    expect(s.timeoutlen).toBe(DEFAULTS.timeoutlen);
    expect(s.startMode).toBe('insert');
    expect(s.enabled).toBe(true);
  });
});

describe('isExcluded', () => {
  const loc = (hostname: string, pathname = '/') => ({ hostname, pathname });

  test('host pattern', () => {
    expect(isExcluded(loc('docs.google.com'), 'docs.google.com')).toBe(true);
    expect(isExcluded(loc('mail.google.com'), 'docs.google.com')).toBe(false);
  });
  test('wildcard subdomains include the bare domain', () => {
    expect(isExcluded(loc('a.example.com'), '*.example.com')).toBe(true);
    expect(isExcluded(loc('example.com'), '*.example.com')).toBe(true);
    expect(isExcluded(loc('badexample.com'), '*.example.com')).toBe(false);
  });
  test('path pattern', () => {
    expect(isExcluded(loc('github.com', '/a/b/edit/main'), 'github.com/*/edit/*')).toBe(true);
    expect(isExcluded(loc('github.com', '/a/b'), 'github.com/*/edit/*')).toBe(false);
  });
  test('ignores comments, blanks and schemes', () => {
    expect(isExcluded(loc('x.com'), '# note\n\nhttps://x.com')).toBe(true);
  });
});
