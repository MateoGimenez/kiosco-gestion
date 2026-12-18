interface SetupStepperProps {
  step: number;
  total: number;
}

/** "Paso 1 de 3" con una barra de tres tramos (el texto es lo que cuenta; la barra acompaña). */
export function SetupStepper({ step, total }: SetupStepperProps) {
  return (
    <div className="setup-steps">
      <p className="setup-steps__label">
        Paso {step} de {total}
      </p>
      <div className="setup-steps__bar" aria-hidden="true">
        {Array.from({ length: total }, (_, i) => (
          <span key={i} className={i < step ? 'setup-steps__seg is-done' : 'setup-steps__seg'} />
        ))}
      </div>
    </div>
  );
}
