# Lessons for a class

Three lessons run at [live.daqifi.com](https://live.daqifi.com/), each about 10 minutes long. They need a browser and no account. The answers of a student stay in the page: nobody else can see them, and they are gone when the page closes.

| Lesson | Send this address | The student learns |
| --- | --- | --- |
| Sample rate | `https://live.daqifi.com/?lesson=sample-rate` | why a rate that is too low shows a wave that does not exist |
| Voltage divider | `https://live.daqifi.com/?lesson=divider` | to predict a voltage, measure it, and find an unknown resistor |
| Noise | `https://live.daqifi.com/?lesson=noise` | why an average is steadier, and which one removes the hum of the mains |

**With the simulated board**, the circuit is ready and a button swaps the resistor. This works in every current browser, also on a tablet or a phone.

**With a Nyquist 1**, use Chrome or Edge on a computer. The student builds the circuit first. The page compares each measurement with what the board really sends, so other parts or another frequency are fine.

| Lesson | For each board |
| --- | --- |
| Sample rate | A signal generator with a sine wave between 1 V and 4 V |
| Voltage divider | A breadboard, wires, two resistors of 10 kΩ, one of 4.7 kΩ and one without a label, between 1 kΩ and 100 kΩ |
| Noise | An AA battery in a holder and a loose wire of about 1 m |

Never give an input less than 0 V or more than 5 V. Never connect +5 V to ground without a resistor between them. The [pins](try-a-board.md#part-2-the-page) are in the guide for a real board.

Nobody has done these lessons with a real board or a class yet. In a room with little hum, the last step of the noise lesson can have another result than 17 or 20 samples.
