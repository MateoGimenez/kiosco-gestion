// Respuesta de GET /api/health. `access` es nuevo (etapa 9): si no viene, se actúa como siempre.
export interface HealthResponse {
  status: string;
  access?: string;
}
