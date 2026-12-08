import { describe, expect, it } from 'vitest';
import { localBreadcrumbs, localChildPath, localParentPath, localPathLabel } from '../src/shared/local-paths';

describe('local path helpers', () => {
  it('joins children with the separator the directory already uses', () => {
    expect(localChildPath('/home/steve', 'Downloads')).toBe('/home/steve/Downloads');
    expect(localChildPath('/home/steve/', 'Downloads')).toBe('/home/steve/Downloads');
    expect(localChildPath('/', 'etc')).toBe('/etc');
    expect(localChildPath('~', 'notes.txt')).toBe('~/notes.txt');
    expect(localChildPath('C:\\Users\\steve', 'Desktop')).toBe('C:\\Users\\steve\\Desktop');
    expect(localChildPath('C:\\Users\\steve\\', 'Desktop')).toBe('C:\\Users\\steve\\Desktop');
    expect(localChildPath('C:\\', 'Windows')).toBe('C:\\Windows');
    expect(localChildPath('', 'file.txt')).toBe('file.txt');
  });

  it('walks parents up to the filesystem root', () => {
    expect(localParentPath('/home/steve/Projects')).toBe('/home/steve');
    expect(localParentPath('/home/steve')).toBe('/home');
    expect(localParentPath('/home')).toBe('/');
    expect(localParentPath('/')).toBe('/');
    expect(localParentPath('/home/steve/')).toBe('/home');
    expect(localParentPath('C:\\Users\\steve\\Desktop')).toBe('C:\\Users\\steve');
    expect(localParentPath('C:\\Users')).toBe('C:\\');
    expect(localParentPath('C:\\')).toBe('C:\\');
    expect(localParentPath('~')).toBe('~');
  });

  it('builds POSIX breadcrumbs with a leading root crumb', () => {
    expect(localBreadcrumbs('/home/steve')).toEqual([
      { label: '/', path: '/' },
      { label: 'home', path: '/home' },
      { label: 'steve', path: '/home/steve' },
    ]);
    expect(localBreadcrumbs('/')).toEqual([{ label: '/', path: '/' }]);
    expect(localBreadcrumbs('/home/steve/')).toEqual(localBreadcrumbs('/home/steve'));
  });

  it('builds Windows breadcrumbs unchanged', () => {
    expect(localBreadcrumbs('C:\\Users\\steve')).toEqual([
      { label: 'C:', path: 'C:\\' },
      { label: 'Users', path: 'C:\\Users' },
      { label: 'steve', path: 'C:\\Users\\steve' },
    ]);
  });

  it('labels directories from their last segment', () => {
    expect(localPathLabel('/')).toBe('/');
    expect(localPathLabel('/home/steve')).toBe('steve');
    expect(localPathLabel('C:\\')).toBe('C:\\');
    expect(localPathLabel('C:\\Work\\Site')).toBe('Site');
  });
});
