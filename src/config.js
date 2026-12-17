import 'dotenv/config';

export const config = {
  port: Number(process.env.PORT || 4300),
  demoPort: Number(process.env.DEMO_PORT || 4400),
  hindsight: {
    url: process.env.HINDSIGHT_URL || 'http://localhost:8888',
    apiKey: process.env.HINDSIGHT_API_KEY || undefined,
    bank: process.env.HINDSIGHT_BANK || 'consentprobe-team'
  },
  llm: {
    baseUrl: (process.env.LLM_BASE_URL || 'https://api.groq.com/openai/v1').replace(/\/$/, ''),
    apiKey: process.env.LLM_API_KEY || '',
    model: process.env.LLM_MODEL || 'openai/gpt-oss-20b'
  },
  teamMember: process.env.TEAM_MEMBER || 'Privacy team'
};
