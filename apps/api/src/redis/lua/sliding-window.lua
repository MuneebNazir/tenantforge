-- Sliding-window log: allows `limit` requests in any period of `window` milliseconds.
--
-- KEYS[1]  sorted set with one entry per allowed request: score = time in ms, member = request id
-- ARGV     limit, window in ms, request id (must be unique, or calls would share one entry)
--
-- Returns { allowed (1 or 0), remaining, ms until the oldest entry leaves the window, now in ms }.
-- Redis runs a script without interruption, so parallel calls cannot pass on the same count.

local key = KEYS[1]
local limit = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local request_id = ARGV[3]

-- The clock of Redis, so API servers whose clocks differ still agree.
local time = redis.call('TIME')
local now = tonumber(time[1]) * 1000 + math.floor(tonumber(time[2]) / 1000)

-- An entry leaves exactly `window` ms after it was added.
redis.call('ZREMRANGEBYSCORE', key, '-inf', now - window)
local count = redis.call('ZCARD', key)

local allowed = 0
if count < limit then
  redis.call('ZADD', key, now, request_id)
  redis.call('PEXPIRE', key, window)
  count = count + 1
  allowed = 1
end
-- A blocked request adds nothing, so retrying while blocked does not postpone the recovery.

local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
local reset = tonumber(oldest[2]) + window - now

return { allowed, math.max(limit - count, 0), reset, now }
