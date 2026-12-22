// Author credit shown in the app, exports and summaries. Change the link here.
export const CREDIT = { name: 'Ahmed Fayyaz', url: 'https://github.com/Ahmedz182', year: 2026 } as const;
export const creditLine = () => '© ' + CREDIT.year + ' ' + CREDIT.name + ' · ' + CREDIT.url;
