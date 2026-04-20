import { z } from 'zod';
import { getChatModel } from './ollama.service';
import { getTranslationContext } from './context.service';
import { applyEvaluationResult, insertFallbackTranslation } from './translation.service';
import { getActivePrompts } from './prompt.service';
import { StructuredOutputParser } from '@langchain/core/output_parsers';
import { PromptTemplate } from '@langchain/core/prompts';
import { RunnableSequence, RunnableRetry } from '@langchain/core/runnables';
import { env } from '@/lib/env';

import { TranslationOption } from '@/types';

/**
 * Define the strict JSON schema we expect the LLM to output.
 */
const evaluationSchema = z.object({
  selectedOptionId: z.string().nullable().describe("The letter ID (e.g., 'A', 'B') of the best option, or null if all are terrible"),
  confidenceScore: z.number().int().min(1).max(10).describe("Quality confidence score from 1 to 10"),
  reasoning: z.string().describe("Brief justification for the evaluation decision"),
});

/**
 * The core brain: Evaluates duplicate translation options.
 * Step A: Prompt LLM with structured output parsing.
 * Step B: If confidence < 7 or null option, trigger generative fallback.
 * Step C: Apply mutations to the database.
 */
export async function evaluateTranslationOptions(
  instanceId: string,
  englishText: string,
  options: TranslationOption[]
) {
  // 1. Retrieve Context
  const contextDocs = await getTranslationContext(englishText);
  const contextText = contextDocs.map(c => `- ${c.englishText}`).join('\n') || 'None';

  // 2. Prepare Options String
  const optionsString = options.map(opt => `Option ${opt.id}: ${opt.text}`).join('\n');

  // 3. Initialize Parser, LLM & Prompts
  const parser = StructuredOutputParser.fromZodSchema(evaluationSchema);
  const llm = await getChatModel();
  const prompts = await getActivePrompts();

  // Step A: Evaluation Chain
  const evalPrompt = PromptTemplate.fromTemplate(prompts.evaluationPrompt);

  // Build the evaluation chain with retry logic for malformed JSON
  const evalChain = RunnableSequence.from([
    evalPrompt,
    llm,
    parser,
  ]).withRetry({
    stopAfterAttempt: 3,
    onFailedAttempt: (error) => {
      console.warn(`[Evaluation] LLM failed to output valid JSON for ${instanceId}. Retrying...`, error.message);
    }
  });

  console.log(`[Evaluation] Starting evaluation for ${instanceId}`);
  let evalResult;
  try {
    evalResult = await evalChain.invoke({
      englishText,
      contextText,
      optionsString,
      format_instructions: parser.getFormatInstructions(),
    });
  } catch (error) {
    console.error(`[Evaluation] Max retries exceeded for ${instanceId}:`, error);
    // If it completely fails, we force a generative fallback
    evalResult = { selectedOptionId: null, confidenceScore: 0, reasoning: "LLM failed to output valid evaluation JSON." };
  }

  // Step B: Generative Fallback Check
  if (evalResult.confidenceScore < env.AI_CONFIDENCE_THRESHOLD || evalResult.selectedOptionId === null) {
    console.log(`[Fallback] Confidence too low (${evalResult.confidenceScore}) or no option selected for ${instanceId}. Generating fallback...`);
    
    const fallbackPrompt = PromptTemplate.fromTemplate(prompts.fallbackPrompt);

    const fallbackChain = RunnableSequence.from([fallbackPrompt, llm]);
    
    const fallbackResponse = await fallbackChain.invoke({
      englishText,
      contextText,
    });

    const generatedTranslation = fallbackResponse.content.toString().trim();

    // Step C (Fallback): Insert AI generated translation and mark others as rejected
    await insertFallbackTranslation(
      instanceId,
      englishText,
      generatedTranslation,
      `Generative fallback triggered. Original evaluation: ${evalResult.reasoning}`
    );

    return {
      instanceId,
      fallbackGenerated: true,
      confidenceScore: evalResult.confidenceScore,
      reasoning: evalResult.reasoning,
      generatedText: generatedTranslation,
    };
  }

  // Step C (Normal): Apply evaluation result to database
  const selectedOption = options.find(o => o.id === evalResult.selectedOptionId);
  
  if (!selectedOption) {
    // Edge case: LLM hallucinates an option ID
    throw new Error(`LLM selected invalid option ID: ${evalResult.selectedOptionId}`);
  }

  const dbResult = await applyEvaluationResult(
    instanceId,
    selectedOption.translationId, 
    evalResult.confidenceScore,
    evalResult.reasoning
  );

  return {
    instanceId,
    fallbackGenerated: false,
    confidenceScore: evalResult.confidenceScore,
    selectedOptionId: evalResult.selectedOptionId,
    reasoning: evalResult.reasoning,
    dbStats: dbResult,
  };
}
