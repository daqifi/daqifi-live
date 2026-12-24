import type { Session } from './session.ts';

/** What the demo shows first: four signals that move in different ways, and the light gate of the pendulum. */
export async function startDemo(session: Session): Promise<void> {
  await session.open();
  session.requestedHz = 1000;
  await session.choose({ analog: 0b1111, digital: 0b1 });
  await session.start();
}
