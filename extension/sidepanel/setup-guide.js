(() => {
  const STORAGE_KEY = 'scholarcal_extension_setup_guide';
  const VERSION = 1;

  function isComplete(record) {
    return Boolean(record && record.version === VERSION);
  }

  globalThis.ScholarCalSetupGuide = Object.freeze({
    STORAGE_KEY,
    VERSION,
    isComplete,
  });
})();
