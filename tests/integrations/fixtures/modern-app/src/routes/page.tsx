import { card, themeClass, title } from './page.css';

export default function Index() {
  return (
    <main className={themeClass}>
      <h1 className={title} data-testid="title">
        Hello
      </h1>
      <section className={card({ tone: 'calm' })} data-testid="card">
        Card
      </section>
    </main>
  );
}
