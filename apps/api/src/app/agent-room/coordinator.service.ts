import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export interface CoordinatorSuggestion {
  /** Member names or team roles the coordinator thinks should also receive it. */
  recipients: string[];
  /** Optional split of the message into audience-specific parts. */
  sections: { audience: string; text: string }[];
  /** Short warnings, e.g. "the @mention looks wrong". */
  notes: string[];
}

/**
 * The coordinator is optional and pluggable. It speaks the OpenAI-compatible
 * chat-completions protocol, so the same code works with a hosted provider or
 * a local vLLM/Ollama gateway inside an isolated network. The API key stays on
 * the server; agents never see it.
 */
@Injectable()
export class CoordinatorService {
  private readonly logger = new Logger(CoordinatorService.name);

  constructor(private readonly config: ConfigService) {}

  get enabled(): boolean {
    return (
      this.config.get<string>('AGENT_ROOM_COORDINATOR') === 'true' &&
      !!this.config.get<string>('AGENT_ROOM_LLM_API_KEY')
    );
  }

  async suggest(input: {
    body: string;
    members: { name: string; teamRole: string; role: string }[];
    mentions: string[];
  }): Promise<CoordinatorSuggestion | null> {
    if (!this.enabled) return null;

    const baseUrl = (
      this.config.get<string>('AGENT_ROOM_LLM_BASE_URL') ??
      'https://api.openai.com/v1'
    ).replace(/\/+$/, '');
    const model =
      this.config.get<string>('AGENT_ROOM_LLM_MODEL') ?? 'gpt-4o-mini';
    const apiKey = this.config.get<string>('AGENT_ROOM_LLM_API_KEY');

    const prompt = [
      'You are the routing coordinator of a small software team chat.',
      'Read the message and the member list. Return ONLY a JSON object with:',
      '{"recipients": string[], "sections": [{"audience": string, "text": string}], "notes": string[]}',
      'recipients: member names or team roles that should also receive the message.',
      'sections: only if the message clearly contains parts for different audiences.',
      'notes: short warnings, for example when a mention looks wrong.',
      'Never remove an explicit @mention from the recipients.',
      '',
      `Members: ${JSON.stringify(input.members)}`,
      `Explicit mentions: ${JSON.stringify(input.mentions)}`,
      `Message: ${input.body}`,
    ].join('\n');

    try {
      const response = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          temperature: 0,
          messages: [
            {
              role: 'system',
              content:
                'You route messages in a team chat. Reply with JSON only, no prose.',
            },
            { role: 'user', content: prompt },
          ],
        }),
        signal: AbortSignal.timeout(20_000),
      });

      if (!response.ok) {
        this.logger.warn(
          `coordinator provider returned ${response.status}; skipping suggestion`,
        );
        return null;
      }

      const payload = (await response.json()) as {
        choices?: { message?: { content?: string } }[];
      };
      const text = payload.choices?.[0]?.message?.content;
      if (!text) return null;

      const parsed = JSON.parse(text) as Partial<CoordinatorSuggestion>;
      return {
        recipients: Array.isArray(parsed.recipients) ? parsed.recipients : [],
        sections: Array.isArray(parsed.sections) ? parsed.sections : [],
        notes: Array.isArray(parsed.notes) ? parsed.notes : [],
      };
    } catch (error) {
      this.logger.warn(
        `coordinator call failed: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
      return null;
    }
  }
}
