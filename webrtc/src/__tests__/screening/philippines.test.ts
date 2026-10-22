import { isInPhilippines } from "../../components/Utils/philippines";

// A Pro Bono request needs a Certificate of Indigency only in the Philippines, and the lawyer is
// shown whether the client's device was there. Sabah and Taiwan sit just across the border, so
// both sides of each are checked.
describe("isInPhilippines", () => {
  test.each([
    ["Manila", 14.5995, 120.9842],
    ["Cebu City", 10.3157, 123.8854],
    ["Davao City", 7.0731, 125.6128],
    ["Basco, Batanes", 20.4487, 121.9702],
    ["Jolo, Sulu", 6.0535, 121.0022],
    ["Bongao, Tawi-Tawi", 5.0292, 119.773],
    ["Puerto Princesa", 9.7392, 118.7353],
    ["Coron, Busuanga", 12.0057, 120.2043],
    ["Cuyo", 10.8517, 121.0094],
    ["Zamboanga City", 6.9214, 122.079],
    ["Legazpi", 13.1391, 123.7438],
    ["Tacloban", 11.2444, 125.0039],
  ])("%s is in the Philippines", (_place, lat, lon) => {
    expect(isInPhilippines(lat, lon)).toBe(true);
  });

  test.each([
    ["Kota Kinabalu, Sabah", 5.9804, 116.0735],
    ["Kudat, Sabah", 6.8837, 116.8477],
    ["Sandakan, Sabah", 5.8402, 118.1179],
    ["Semporna, Sabah", 4.4818, 118.6113],
    ["Banggi Island, Sabah", 7.2667, 117.1667],
    ["Kaohsiung, Taiwan", 22.6273, 120.3014],
    ["Orchid Island, Taiwan", 22.0447, 121.5486],
    ["Taipei", 25.033, 121.5654],
    ["Hong Kong", 22.3193, 114.1694],
    ["Tokyo", 35.6762, 139.6503],
    ["Jakarta", -6.2088, 106.8456],
    ["Manado, Indonesia", 1.4748, 124.8421],
  ])("%s is outside", (_place, lat, lon) => {
    expect(isInPhilippines(lat, lon)).toBe(false);
  });
});
