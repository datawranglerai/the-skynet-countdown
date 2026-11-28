import './about.css';

export default function About() {
  return (
    <article className="about-page container" aria-labelledby="about-heading" data-analytics-area="about">
      <header className="about-header">
        <h1 id="about-heading">Why I built the <span className="about-title-subject">Skynet Countdown<span className="about-accent">.</span></span></h1>
        <p className="about-byline">By datawranglerai</p>
      </header>

      <div className="about-essay">
        <p>I've spent about a decade building and evaluating machine learning systems. Say someone wants to give an agent access to prod. I want to know what it can do with that access and who can stop it once it's running.</p>
        <p>There's always another model launch to argue about. I built the Countdown to keep a record of what people handed over and what happened afterwards.</p>
        <p>I use an AI workflow to write the reports and rate incidents against <a href="#/methodology">the published criteria</a>. Each report links to the source and gives the reason for each rating. If you think the score's wrong, you can point to the bit you disagree with.</p>

        <section className="about-example" aria-labelledby="about-example-heading">
          <h2 id="about-example-heading">The Medicare portal incident<span>.</span></h2>
          <p>An AI agent got past the public part of Australia's Medicare portal. The report shows what it accessed and how that affected the score.</p>
          <a className="text-link" href="#/incidents/2026-09-24-openai-medicare-agent">Read the Medicare portal report</a>
        </section>
      </div>
    </article>
  );
}
