// The number of trusted proxies comes from TRUST_PROXY (0 = none) so req.ip is the client.
const loadApp = (value) => {
  process.env.TRUST_PROXY = value;
  let app;
  jest.isolateModules(() => {
    app = require('../../app');
  });
  return app;
};

afterAll(() => delete process.env.TRUST_PROXY);

describe('trust proxy', () => {
  it('trusts no proxy by default', () => {
    expect(loadApp('').get('trust proxy')).toBe(0);
    expect(loadApp('nope').get('trust proxy')).toBe(0);
  });

  it('trusts the configured hops behind the production proxy', () => {
    expect(loadApp('1').get('trust proxy')).toBe(1);
  });
});
