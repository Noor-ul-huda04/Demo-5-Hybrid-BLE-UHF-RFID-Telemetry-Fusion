import { GoogleGenAI, Type } from '@google/genai';
import type { InspectionResultStatus } from '../../src/types/telemetry.ts';

export interface VisionInspectionOutcome {
  aiResult: InspectionResultStatus;
  confidence: number;
  anomalyIndicators: string[];
  summary: string;
}

export async function analyzeCapturedComponentImage(params: {
  imageDataUrl: string;
  componentId: string;
  componentName: string;
}): Promise<VisionInspectionOutcome> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('AI Vision model unavailable: GEMINI_API_KEY is not configured on the server.');
  }

  const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/.exec(params.imageDataUrl);
  if (!match) {
    throw new Error('Invalid image capture payload. Expected base64 data URL.');
  }

  const mimeType = match[1];
  const base64Data = match[2];

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: {
      parts: [
        {
          inlineData: {
            mimeType,
            data: base64Data,
          },
        },
        {
          text: `Inspect this aerospace component (${params.componentId} - ${params.componentName}) for visible surface defects, cracks, corrosion, impact dents, misalignment, or foreign object debris. Return JSON matching the schema.`,
        },
      ],
    },
    config: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          aiResult: {
            type: Type.STRING,
            description: 'PASS, REVIEW_REQUIRED, or FLAGGED',
          },
          confidence: {
            type: Type.NUMBER,
            description: 'Confidence score between 0 and 1',
          },
          anomalyIndicators: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          summary: {
            type: Type.STRING,
          },
        },
        required: ['aiResult', 'confidence', 'anomalyIndicators', 'summary'],
      },
    },
  });

  const rawText = response.text?.trim();
  if (!rawText) {
    throw new Error('AI Vision returned an empty response.');
  }
  const parsed = JSON.parse(rawText) as Partial<VisionInspectionOutcome>;
  const validStatus: InspectionResultStatus =
    parsed.aiResult === 'PASS' || parsed.aiResult === 'FLAGGED' || parsed.aiResult === 'REVIEW_REQUIRED'
      ? parsed.aiResult
      : 'REVIEW_REQUIRED';

  return {
    aiResult: validStatus,
    confidence: Math.max(0, Math.min(1, Number(parsed.confidence ?? 0.75))),
    anomalyIndicators: Array.isArray(parsed.anomalyIndicators)
      ? parsed.anomalyIndicators.map(String)
      : [],
    summary: String(parsed.summary ?? 'Visual inspection completed.'),
  };
}
