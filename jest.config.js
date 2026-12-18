// One Jest config, four projects: unit, integration (Testcontainers), pact-consumer, pact-provider.
const base = {
  transform: { '^.+\\.ts$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.test.json' }] },
  moduleNameMapper: { '^@saga/(messaging|auth)$': '<rootDir>/libs/$1/src' },
  testEnvironment: 'node',
};
module.exports = {
  testTimeout: 240000,
  reporters: ['default', ['jest-junit', { outputDirectory: process.env.JUNIT_DIR || 'reports', outputName: `jest-${process.env.JEST_LAYER || 'all'}.xml` }]],
  projects: [
    { ...base, displayName: 'unit', testMatch: ['**/{libs,services}/*/test/**/*.spec.ts'] },
    { ...base, displayName: 'integration', testMatch: ['**/services/*/test/**/*.int-spec.ts'], testTimeout: 240000 },
    { ...base, displayName: 'pact-consumer', testMatch: ['**/services/orders/test/pact/*.consumer.pact.ts'], testTimeout: 60000 },
    { ...base, displayName: 'pact-provider', testMatch: ['**/services/{payments,ledger}/test/pact/*.provider.pact.ts'], testTimeout: 60000 },
  ],
};
