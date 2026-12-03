import { planSaveSteps, stepLabel } from '../../components/ProfileSettings/components/saveSteps';

const nothing = { countryChanged: false, photo: false, banner: false, address: false, isLawyer: false };

test('a client with nothing new to upload only saves the profile', () => {
  expect(planSaveSteps(nothing).map((s) => s.id)).toEqual(['profile']);
});

test('a lawyer with a new country, photo, banner and address runs every step in save order', () => {
  const steps = planSaveSteps({ countryChanged: true, photo: true, banner: true, address: true, isLawyer: true });
  expect(steps.map((s) => s.id)).toEqual(['country', 'photo', 'banner', 'address', 'profile', 'lawyerCard']);
});

test('labels read as to-do, in progress and done, and a missed address says so', () => {
  expect(stepLabel({ id: 'profile' }, 'todo')).toBe('Save your profile');
  expect(stepLabel({ id: 'profile' }, 'now')).toBe('Saving your profile…');
  expect(stepLabel({ id: 'profile' }, 'done')).toBe('Profile saved');
  expect(stepLabel({ id: 'address' }, 'done')).toBe('Address found');
  expect(stepLabel({ id: 'address', missed: true }, 'done')).toBe('Address not found on the map');
  expect(stepLabel({ id: 'lawyerCard' }, 'now')).toBe('Updating your lawyer card…');
});
