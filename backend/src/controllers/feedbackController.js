import { recordFeedbackSubmission } from '../services/feedbackService.js';

export async function handleSubmitFeedback(req, res, next) {
  try {
    const feedback = await recordFeedbackSubmission(req.body, {
      userId: req.auth?.userId || null,
    });

    res.status(201).json({
      success: true,
      feedback,
      message: 'Thank you for your feedback! We have recorded your submission.',
    });
  } catch (err) {
    next(err);
  }
}
