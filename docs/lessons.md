# Lessons for a class

Three lessons run at [live.daqifi.com](https://live.daqifi.com/), each about 10 minutes long. They need a browser and no account. The answers of a student stay in the page: nobody else can see them, and they are gone when the page closes.

| Lesson | Send this address | The student learns |
| --- | --- | --- |
| Sample rate | `https://live.daqifi.com/?lesson=sample-rate` | why a rate that is too low shows a wave that does not exist |
| Voltage divider | `https://live.daqifi.com/?lesson=divider` | to predict a voltage, measure it, and find an unknown resistor |
| Noise | `https://live.daqifi.com/?lesson=noise` | why an average is steadier, and which error it can’t correct |

**With the simulated board**, the circuit is ready and a button swaps the resistor. This works in every current browser, also on a tablet or a phone.

**With a Nyquist 1**, use Chrome or Edge on a computer. The student builds the circuit first. The page compares each measurement with what the board really sends, so other parts or another frequency are fine.

| Lesson | For each board |
| --- | --- |
| Sample rate | A signal generator with a sine wave between 1 V and 4 V |
| Voltage divider | A breadboard, wires, two resistors of 1 kΩ, one of 470 Ω and one without a label, between 220 Ω and 2.2 kΩ |
| Noise | An AA battery in a holder |

Never give an input less than 0 V or more than 5 V. Never connect +5 V to ground without a resistor between them. The [pins](try-a-board.md#part-2-the-page) are in the guide for a real board.

Keep the resistors of the divider this small. An input of a Nyquist 1 is like a resistor of 20 kΩ to ground, and it changes the voltage between large resistors. With two of 10 kΩ, the board shows 2.0 V and not 2.5 V.

Nobody has done these lessons with a real board or a class yet. The numbers of the last noise step come from a free input of a real board: about 15 mV where 0 V would be right. Another board can have another offset.
