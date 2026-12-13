const districts = {
  新界: ['葵青區', '荃灣區', '屯門區', '元朗區', '北區', '大埔區', '沙田區', '西貢區', '離島區'],
  九龍: ['油尖旺區', '深水埗區', '九龍城區', '黃大仙區', '觀塘區'],
  港島: ['中西區', '灣仔區', '東區', '南區'],
};

export const REGIONS = ['全港', ...Object.keys(districts)];
const byDistrict = new Map(Object.entries(districts).flatMap(([region, names]) => names.map(name => [name, region])));
export function regionOf(district) { return byDistrict.get(district) || ''; }
