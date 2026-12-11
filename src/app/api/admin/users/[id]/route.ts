import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { AuditAction, Prisma, UserRole } from '@prisma/client';
import { createAuditLog } from '@/lib/audit';
import { deleteFromCloudinary } from '@/lib/cloudinary';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const session = await getServerSession(authOptions);

    if (!session || session.user?.role !== 'ADMIN') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
    }

    const user = await prisma.user.findUnique({
      where: { id: params.id },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        role: true,
        status: true,
        createdAt: true,
        lastLoginAt: true,
        emailVerified: true,
      },
    });

    if (!user) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }

    return NextResponse.json(user);
  } catch (error) {
    console.error('Admin user fetch error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const session = await getServerSession(authOptions);

    if (!session || session.user?.role !== 'ADMIN') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
    }

    const body = await request.json();
    const { role, status, firstName, lastName } = body;

    if (role !== undefined && role !== null && role !== '' && !Object.values(UserRole).includes(role)) {
      return NextResponse.json({ error: 'Unknown role' }, { status: 400 });
    }
    const before = await prisma.user.findUnique({ where: { id: params.id }, select: { role: true } });
    if (!before) return NextResponse.json({ error: 'User not found' }, { status: 404 });
    const roleChanged = Boolean(role) && role !== before.role;

    const user = await prisma.user.update({
      where: { id: params.id },
      data: {
        ...(role && { role }),
        ...(status && { status }),
        ...(firstName !== undefined && { firstName }),
        ...(lastName !== undefined && { lastName }),
        // A role change ends the user's sessions: their old token still carries the old role.
        ...(roleChanged && { sessionVersion: { increment: 1 } }),
      },
      // Never send the password hash or 2FA secret back (this used to return the whole row).
      select: { id: true, email: true, firstName: true, lastName: true, role: true, status: true, createdAt: true, lastLoginAt: true, emailVerified: true },
    });

    // Every role change is written to the audit log with who made it (ids and roles only).
    if (roleChanged) {
      await createAuditLog({
        userId: session.user.id,
        action: AuditAction.UPDATE,
        resourceType: 'User',
        resourceId: params.id,
        description: `User role changed from ${before.role} to ${role} by admin`,
        metadata: { field: 'role', from: before.role, to: role },
      });
    }

    return NextResponse.json(user);
  } catch (error) {
    console.error('Admin user update error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest, { params }: { params: { id: string } }) {
  try {
    const session = await getServerSession(authOptions);

    if (!session || session.user?.role !== 'ADMIN') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
    }

    // Don't allow admins to delete themselves
    if (session.user?.id === params.id) {
      return NextResponse.json({ error: 'Cannot delete your own account' }, { status: 400 });
    }

    // Check if user exists and fetch profile image info
    const userExists = await prisma.user.findUnique({
      where: { id: params.id },
      select: { 
        id: true, 
        email: true, 
        role: true,
        profileImageUrl: true,
      },
    });

    if (!userExists) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }

    // Clean up profile photo from Cloudinary if exists
    if (userExists.profileImageUrl) {
      try {
        // Extract Cloudinary publicId from profileImageUrl
        // The profileImageUrl is stored as JSON and may contain publicId
        const profileImage = userExists.profileImageUrl as any;
        
        if (profileImage && typeof profileImage === 'object' && profileImage.publicId) {
          // Delete the profile photo from Cloudinary
          await deleteFromCloudinary(profileImage.publicId, 'image');
          console.log(`[User Delete] Successfully deleted Cloudinary image for user ${params.id}: ${profileImage.publicId}`);
        } else if (typeof profileImage === 'string' && profileImage.includes('cloudinary')) {
          // If profileImageUrl is a string URL, extract publicId from the URL
          // Example URL: https://i.ytimg.com/vi/LzMXdnABrCM/maxresdefault.jpg
          const urlParts = profileImage.split('/');
          const uploadIndex = urlParts.indexOf('upload');
          if (uploadIndex !== -1 && uploadIndex + 2 < urlParts.length) {
            // Get the path after /upload/v{version}/
            const pathAfterUpload = urlParts.slice(uploadIndex + 2).join('/');
            // Remove file extension
            const publicId = pathAfterUpload.replace(/\.[^/.]+$/, '');
            await deleteFromCloudinary(publicId, 'image');
            console.log(`[User Delete] Successfully deleted Cloudinary image for user ${params.id}: ${publicId}`);
          }
        }
      } catch (cloudinaryError) {
        // Log the error but don't fail the user deletion
        console.error(`[User Delete] Failed to delete Cloudinary image for user ${params.id}:`, cloudinaryError);
        // Continue with user deletion even if Cloudinary cleanup fails
      }
    }

    // SOFT DELETE: Update status to SUSPENDED and mark for deletion
    // This avoids foreign key constraint issues with related records
    await prisma.user.update({
      where: { id: params.id },
      data: {
        status: 'SUSPENDED',
        email: `deleted_${Date.now()}_${userExists.email}`, // Prevent email reuse
        firstName: '[DELETED]',
        lastName: 'User',
        profileImageUrl: Prisma.JsonNull,
      },
    });

    // Log the deletion action
    await prisma.auditLog.create({
      data: {
        userId: params.id,
        actionedBy: session.user.id,
        action: 'DELETE',
        resourceType: 'User', // ✅ Added to fix missing resourceType error
        resourceId: params.id, // ✅ Fixed: changed from entityId to resourceId (matches schema)
        description: `User ${userExists.email} (${userExists.role}) was deleted by admin`,
        metadata: {
          deletedEmail: userExists.email,
          deletedRole: userExists.role,
          deletedBy: session.user.email,
        },
      },
    });

    return NextResponse.json({ 
      message: 'User deleted successfully',
      deleted: true 
    });
  } catch (error: any) {
    console.error('Admin user delete error:', error);
    
    // Handle specific Prisma errors
    if (error.code === 'P2025') {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }
    
    if (error.code === 'P2003') {
      return NextResponse.json({ 
        error: 'Cannot delete user due to related records. Please contact support.' 
      }, { status: 400 });
    }
    
    // Generic error with helpful message
    return NextResponse.json({ 
      error: 'Failed to delete user. Please try again or contact support.',
      details: process.env.NODE_ENV === 'development' ? error.message : undefined
    }, { status: 500 });
  }
}
