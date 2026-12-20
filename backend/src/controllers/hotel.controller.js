import { hotelService } from '../services/hotel.service.js';
import { ApiResponse } from '../utils/apiResponse.js';
import { ApiError } from '../utils/apiError.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const getAllHotelServices = asyncHandler(async (req, res) => {
  const { status, query, page, limit } = req.query;
  const result = await hotelService.getAllServices({ status, query, page, limit });
  return ApiResponse.paginated(res, result.items, result.pagination, 'Hotel services retrieved');
});

export const getHotelServiceById = asyncHandler(async (req, res) => {
  const service = await hotelService.getServiceById(req.params.idOrSlug);
  if (!service) throw ApiError.notFound('Hotel service package not found');
  return ApiResponse.success(res, service, 'Hotel service details retrieved');
});

export const createHotelService = asyncHandler(async (req, res) => {
  const service = await hotelService.createService(req.body, req);
  return ApiResponse.created(res, service, 'Hotel service package created');
});

export const updateHotelService = asyncHandler(async (req, res) => {
  const service = await hotelService.updateService(req.params.id, req.body, req);
  return ApiResponse.success(res, service, 'Hotel service package updated');
});

export const deleteHotelService = asyncHandler(async (req, res) => {
  await hotelService.deleteService(req.params.id, req);
  return ApiResponse.success(res, { deleted: true }, 'Hotel service package deleted');
});

export const quoteHotelRequest = asyncHandler(async (req, res) => {
  const quote = await hotelService.quoteRequest(req.body);
  return ApiResponse.success(res, quote, 'Hotel reservation quote calculated');
});

export const createHotelRequest = asyncHandler(async (req, res) => {
  const order = await hotelService.createRequest(req.body, req.user, req);
  return ApiResponse.created(res, order, 'Hotel reservation request submitted');
});

export const getMyHotelRequests = asyncHandler(async (req, res) => {
  const result = await hotelService.getMyRequests(req.user._id, req.query);
  return ApiResponse.paginated(res, result.items, result.pagination, 'My hotel reservation requests retrieved');
});

export const getAllHotelRequests = asyncHandler(async (req, res) => {
  const result = await hotelService.getAllRequests(req.query);
  const items = (result.items || []).map((doc) =>
    typeof doc?.toJSON === 'function' ? doc.toJSON({ isAdmin: true }) : doc
  );
  return ApiResponse.paginated(res, items, result.pagination, 'Hotel reservation requests retrieved');
});
