// Standard error types used by command services (infrastructure building block,
// not a shared domain model). DomainError -> 422, ConcurrencyError -> 409.

class DomainError extends Error {
  constructor(message) {
    super(message);
    this.name = 'DomainError';
    this.httpStatus = 422;
  }
}

class ConcurrencyError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ConcurrencyError';
    this.httpStatus = 409;
  }
}

class NotFoundError extends Error {
  constructor(message) {
    super(message);
    this.name = 'NotFoundError';
    this.httpStatus = 404;
  }
}

module.exports = { DomainError, ConcurrencyError, NotFoundError };
