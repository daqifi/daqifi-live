# Names, units and scales for inputs

**The owner chose this as the next feature on 2026-12-24.** The two slices are still drafts, and no code exists. The picture is a mock-up, made from the page with simulated signals.

Slices: [describe input](../../model/slices/describe-input.md) and [show described signals](../../model/slices/show-described-signals.md).

Most sensors give a voltage that stands for something else. Today the person calculates it in a spreadsheet.

![Mock-up: a form with a name, a unit and two known points](describe-an-input.png)

The picture still has volts at the side of the strip. The proposal shows bar there.

The risk is a wrong scale, because its values look right. Thus the file always keeps the volts, and the page never uses a scale from an earlier visit.

**One question needs an answer before the approval:** what happens to a scale when the same board, or another one, connects again? The [slice](../../model/slices/describe-input.md#undecided-connect-again-after-a-recording-with-a-scale) has the cases and a recommendation.

**This adds a column to the file.** The approved rules of [saving](../../model/slices/save-recording.md) need a new version for a described input.
