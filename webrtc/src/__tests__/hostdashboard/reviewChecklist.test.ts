import {
  buildReviewChecks,
  summarise,
  type ReviewChecklistInput,
} from '../../components/SuperAdmin/LawyerOnboarding/reviewChecklist';

function input(overrides: Partial<ReviewChecklistInput> = {}): ReviewChecklistInput {
  return {
    id_card_url: 'blob:id',
    affidavit_url: 'blob:affidavit',
    selfie_url: null,
    profile_pic_url: null,
    face_match_distance: null,
    generic_verification_state: 'completed',
    generic_verification_matched: false,
    generic_verification_confidence: 0,
    ...overrides,
  };
}

const states = (checks: ReturnType<typeof buildReviewChecks>) =>
  Object.fromEntries(checks.map((c) => [c.key, c.state]));

describe('buildReviewChecks', () => {
  it('the screenshot case: only the ID and affidavit, unmatched web check, IBP unchecked', () => {
    const checks = buildReviewChecks(input(), { checked: false });
    expect(checks).toHaveLength(7);
    expect(states(checks)).toEqual({
      id_card: 'ok',
      affidavit: 'ok',
      selfie: 'warn',
      profile: 'warn',
      face: 'idle',
      web: 'warn',
      ibp: 'idle',
    });
    expect(summarise(checks)).toEqual({ clear: 2, open: 5, total: 7 });
  });

  it('everything verified', () => {
    const checks = buildReviewChecks(
      input({
        selfie_url: 'blob:selfie',
        profile_pic_url: 'blob:profile',
        face_match_distance: 0.3,
        generic_verification_matched: true,
      }),
      { checked: true, valid: true },
    );
    expect(checks.every((c) => c.state === 'ok')).toBe(true);
    expect(summarise(checks)).toEqual({ clear: 7, open: 0, total: 7 });
  });

  it('web check not applicable is left out', () => {
    for (const state of ['not_applicable', null, undefined]) {
      const checks = buildReviewChecks(input({ generic_verification_state: state }), { checked: false });
      expect(checks).toHaveLength(6);
      expect(checks.find((c) => c.key === 'web')).toBeUndefined();
    }
  });

  it('IBP is left out when the IBP card is not shown', () => {
    const checks = buildReviewChecks(input(), null);
    expect(checks.find((c) => c.key === 'ibp')).toBeUndefined();
  });

  it('face distance at or over the threshold is a warning', () => {
    const face = (d: number) =>
      buildReviewChecks(input({ face_match_distance: d }), null).find((c) => c.key === 'face')!;
    expect(face(0.5)).toMatchObject({ state: 'warn', note: 'No match' });
    expect(face(0.7)).toMatchObject({ state: 'warn', note: 'No match' });
    expect(face(0.49)).toMatchObject({ state: 'ok', note: 'Match' });
  });

  it('IBP failure states', () => {
    const ibp = (o: Parameters<typeof buildReviewChecks>[1]) =>
      buildReviewChecks(input(), o).find((c) => c.key === 'ibp')!;
    expect(ibp({ checked: true, error: true })).toMatchObject({ state: 'warn', note: 'Check failed' });
    expect(ibp({ checked: true, valid: false })).toMatchObject({ state: 'warn', note: 'No valid record' });
  });

  it('web check still running is not a warning', () => {
    for (const [state, note] of [['queued', 'Queued'], ['running', 'Running']] as const) {
      const web = buildReviewChecks(input({ generic_verification_state: state }), null).find(
        (c) => c.key === 'web',
      )!;
      expect(web).toMatchObject({ state: 'idle', note });
    }
  });
});
