export {};

// eslint-disable-next-line @typescript-eslint/no-var-requires
const appConfig = require('../../app.json');

describe('app version', () => {
  it('should be version 1.3.5', () => {
    expect(appConfig.expo.version).toBe('1.3.5');
  });
});
