const { sendError } = require('../utils/response');

function validate(validatorFn) {
  return (req, res, next) => {
    const errors = validatorFn(req.body);
    if (errors.length > 0) {
      return sendError(res, 400, 'Validation failed.', errors);
    }
    return next();
  };
}

module.exports = {
  validate,
};
