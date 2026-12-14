module.exports = function (api) {
  api.cache(true);
  return {
    presets: [
      // WatermelonDB models need legacy decorators. Since SDK 56 the preset
      // applies them itself, after TypeScript strips `field!: T` declarations;
      // a decorators plugin listed here would run first and fail on them.
      ['babel-preset-expo', { jsxImportSource: 'nativewind', decorators: { legacy: true } }],
    ],
    plugins: ['react-native-worklets/plugin'],
  };
};
