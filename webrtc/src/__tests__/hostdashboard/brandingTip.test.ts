import { brandingTip, type BrandingHelperState } from '../../components/SuperAdmin/Branding/brandingTip';

const COMPLETE: BrandingHelperState = {
  productName: 'Cruz Law',
  welcomeLine: 'Welcome.',
  logo: 'data:image/png;base64,AAAA',
  bannerHeadline: 'Justice, simplified',
  bannerImage: null,
  anyInvalid: false,
};

describe('brandingTip', () => {
  it('asks to fix an invalid colour before anything else', () => {
    expect(brandingTip({ ...COMPLETE, productName: '', anyInvalid: true })).toMatch(/hex code/);
  });

  it('then walks through name, logo, welcome line and banner in that order', () => {
    expect(brandingTip({ ...COMPLETE, productName: ' ', logo: null })).toMatch(/firm's name/);
    expect(brandingTip({ ...COMPLETE, logo: null, welcomeLine: '' })).toMatch(/logo/);
    expect(brandingTip({ ...COMPLETE, welcomeLine: '' })).toMatch(/welcome line/);
    expect(brandingTip({ ...COMPLETE, bannerHeadline: '' })).toMatch(/banner/);
  });

  it('counts a banner image alone as a banner', () => {
    expect(brandingTip({ ...COMPLETE, bannerHeadline: '', bannerImage: 'data:image/png;base64,AAAA' })).toMatch(/Looking good/);
  });

  it('says so when everything is filled in', () => {
    expect(brandingTip(COMPLETE)).toMatch(/Looking good/);
  });
});
