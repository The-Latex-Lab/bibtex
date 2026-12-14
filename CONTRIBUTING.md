# Contributing

Bug reports and fixes are welcome.

## Reporting a bug

Open an issue with the identifier or a small reference file that shows it, what you got and what you expected. For a style problem, say which style guide rule it breaks.

## Sending a fix

1. Fork, make a branch, make the change.
2. Add a test that fails before your change and passes after it (`tests/`).
3. Run `npm test`. Everything must pass.
4. Open a pull request saying what it fixes and why.

Keep changes small and focused. The tests run offline: don't add tests that call real services.

For changes to the style files in `engine/styles/csl/`, mark each change with a `LOCAL DEVIATION` comment explaining why, and consider sending it upstream to the [CSL styles project](https://github.com/citation-style-language/styles) too.

## Licence

By sending a contribution you agree it is licensed under Apache 2.0, as the licence's section 5 says. Changes to the CSL files are under CC BY-SA 3.0, like the files themselves.
