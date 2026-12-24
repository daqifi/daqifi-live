# Contribute to DAQiFi Live

Read the [intent](docs/intent.md) and the [evidence](docs/evidence.md). Use [GitHub Issues](https://github.com/daqifi/daqifi-live/issues) for priorities, dependencies and progress. Link the issue in your pull request.

## Change one behavior at a time

1. Check the affected slice in [model.em](model/model.em). Add a slice when the workflow changes.
2. Put the rules and failure scenarios in its [slice document](model/slices/). Give each invariant a stable ID. Record unresolved decisions before implementation.
3. Wait until a person has approved the slice. A `draft` slice is a proposal. Do not implement it, and never change its status for the reviewer.
4. Write a failing acceptance test. Cite the invariant it checks. Test the behavior through the page or the session, with the simulated board behind it.
5. Implement the smallest change that passes the test. Update the simulated board with the same change. Check its assumptions against the firmware source and recorded replies of a board.
6. Record which checks ran. Keep proposals, simulated results and results from a real board distinct. Only record a review or a bench test that occurred.

Use the current slice document as the specification. Generate diagrams from the model. Keep design decisions beside the behavior they affect.

## Work with a board

Default to the simulated board. Keep CI offline from the bench. Ask the owner of the board before a physical run.
Never write to an SD card, delete from it or format it. Turn SD logging off before any USB stream, or the firmware writes over the last recording.
Keep serial numbers out of commits, screenshots, issues and pull requests.

## Review prose

Use [Humanizer](.agents/skills/humanizer/SKILL.md) for all text people read, including messages on the page, issues and pull requests. Apply the [technical writing skill](.agents/skills/technical-writing/SKILL.md). Verify the facts again after editing.

The vendored Humanizer skill and its license come from [blader/humanizer at a7d8ee0](https://github.com/blader/humanizer/tree/a7d8ee075f06e624024beac0d4485b179a5e16ab). Update both files together.

## Run the checks

Use Node.js 24 and the version of [em](https://github.com/milehimikey/em) in `.em-version`.

```sh
em_cli() { npx --yes "@milehimikey/em@$(cat .em-version)" "$@"; }
em_cli validate model/model.em --strict
em_cli render model/model.em -o model/model.svg
```

The SVG contains the text of the slice documents. Render it after every change to the model or a slice, and commit both together. Then check the code:

```sh
npm ci
npm run check
npm test
npm run test:browser
em_cli coverage model/model.em --tests tests --include-ready --strict
```

The browser tests use the Chrome of your computer. Set `BROWSER` to `firefox` or `webkit` for the others, after `npx playwright-core install firefox webkit`.
`npm run faults` makes 200 visits to simulated boards that lose commands and bytes, get stuck or are unplugged, and checks each visit. Run it after a change of the session. It takes about a minute.

`npm run measure` prints the frame rate and the losses at the highest load. `npm run measure -- soak 30` runs until memory is full. Both use the simulated board.
