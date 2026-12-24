# Three proposals

**Nobody has approved these, and no code exists.** The pictures are mock-ups, made from the page with simulated signals.

| Proposal | What a person can do | Size | Recommendation |
| --- | --- | --- | --- |
| [Save a part](#save-a-part) | Save the seconds on the screen, and not the whole recording | Small | First |
| [Names, units and scales](#names-units-and-scales) | Read `Pressure 2.31 bar` in place of `AI0 1.42 V` | Medium | Second |
| [Open a saved recording](#open-a-saved-recording) | Look at a file again, without a board | Medium | Third |

Approve or reject each one alone. A rejected proposal leaves the model with its slices.

## Save a part

Slices: [save part](../../model/slices/save-part.md) and [show saved part](../../model/slices/show-saved-part.md).

At the highest rate of 16 analog inputs, a recording has too many rows for Excel after 3.6 minutes. With digital lines alone, that takes 66 seconds. The interesting part is often a few seconds long.

![Mock-up: a question with two choices, the part on the screen or everything](save-a-part.png)

The risk is that a person saves a part and thinks that everything is safe. Thus the recording still shows `Not saved`, and the page still asks before it removes it.

No approved rule changes.

## Names, units and scales

Slices: [describe input](../../model/slices/describe-input.md) and [show described signals](../../model/slices/show-described-signals.md).

Most sensors give a voltage that stands for something else. Today the person calculates it in a spreadsheet.

![Mock-up: a form with a name, a unit and two known points](describe-an-input.png)

The picture still has volts at the side of the strip. The proposal shows bar there.

The risk is a wrong scale, because its values look right. Thus the file always keeps the volts, and the page never uses a scale from an earlier visit.

**This adds a column to the file.** The approved rules of [saving](../../model/slices/save-recording.md) need a new version for a described input.

## Open a saved recording

Slices: [open recording file](../../model/slices/open-recording-file.md) and [show opened file](../../model/slices/show-opened-file.md).

A teacher can send a recording to a class, and each student can look at it without a board. Today the page can save a file but cannot read one.

![Mock-up: the name of a file at the top, with its signals and its gaps](open-a-file.png)

The risk is a file that somebody changed. Thus the page refuses a file with a wrong row, and never says that nothing was lost. It opens a file only while no board is connected.

No approved rule changes. The file takes more memory than the recording did, so measure that first.

## Not proposed: a lesson mode

A lesson can use the demo as it is now. A worksheet of one page tells a class what to look for, and needs no code. Opening a file covers the next step, because a teacher can prepare a recording with a question in it.
