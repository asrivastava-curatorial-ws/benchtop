/**
 * @huggingface/transformers, left out: captions from speech need models downloaded from
 * Hugging Face, which an offline build cannot do.  Benchtop's Transcription and Subtitles
 * tool makes subtitle files on this computer that OpenCut can import.
 */
export type AutomaticSpeechRecognitionPipeline = (audio: Float32Array, options?: unknown) => Promise<unknown>;
export type AutomaticSpeechRecognitionOutput = { text: string; chunks?: { text: string; timestamp: [number, number] }[] };

export async function pipeline(): Promise<AutomaticSpeechRecognitionPipeline> {
  throw new Error('Automatic captions need models from Hugging Face, which this offline build of OpenCut leaves out. Make an SRT file with Benchtop’s Transcription and Subtitles tool and import it instead.');
}

export const env = { allowLocalModels: false, allowRemoteModels: false, backends: { onnx: {} } };
