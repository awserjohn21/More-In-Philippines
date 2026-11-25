import * as fs from 'fs';
import * as path from 'path';

/**
 * The top bars use the brand sidebar colour, which is dark in light mode too. Judging the logo by
 * the theme's mode alone left a dark logo invisible on them, so each dark spot says so.
 */
const read = (rel: string) => fs.readFileSync(path.join(__dirname, '../../components', rel), 'utf-8');

describe('the logo is told its real background where it is dark', () => {
  it.each(['Admin/LawyerTopBar.tsx', 'Client/AppTopBar.tsx', 'Auth/AuthPageShell.tsx'])('%s', (file) => {
    expect(read(file)).toMatch(/<BrandGlyph[^>]*surface="dark"/);
  });

  it('the public footer', () => {
    expect(read('Landing/PublicFooter.tsx')).toMatch(/<Logomark[^>]*surface="dark"/);
  });

  it('the public bar draws the mark in the teal text ink on a light surface', () => {
    expect(read('Misc/PublicNav.tsx')).toContain('const ink = bannerImage ? onDark : theme.palette.text.primary');
  });

  it('the badge card band', () => {
    expect(read('ProfileSettings/components/BadgeIdCard.tsx')).toMatch(/<BrandLogoImage[^>]*surface="dark"/);
  });
});
